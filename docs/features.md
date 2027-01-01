# Features

Admitted source surface and its limits. Anything else refuses at generation or throws at an explicit runtime check.
There is no JavaScript interpreter or dynamic module loader.

## Language

Any value can be thrown; it and `Error` identity survive catches, rethrows, and promise reactions.

| Area | Admitted | Refuses |
| --- | --- | --- |
| Modules | Named/namespace imports, re-exports, local TS/JS, `?raw`, JSON files, literal `import()`, ordered initialization | `namespace` bodies, runtime-selected modules, top-level `await` in lazy modules, read `var` in lazy modules, writes through `N.member`, dependencies on the entry |
| Control flow | All statements, labels, `switch` fallthrough, `try`/`catch`/`finally` (including suspending), function-scoped `var` (read unset as `undefined`, also when its type excludes it), `for...in`/`for...of` into existing targets and assignment patterns | A `try` around `startEngine` that returns or yields a frame after it; labeled jumps out of statically unrolled loops; a function value read in another `switch` clause than declares it; an unset variable whose value goes on to a place whose type excludes `undefined` (stops at run time) |
| Functions | Generics, defaults, rest, destructuring, recursion, `call`/`apply`/`bind`, a class's method held as a value and called on any object, function objects with properties, signature-selected function arms in data unions, extra arguments evaluated and ignored, `arguments` of a function with a rest parameter, `console` methods as values (output erased) | Unresolved type arguments, stored generic `this`, `arguments` in a function without a rest parameter or with an optional one, narrowing a stored function's signature, function unions without matching parameter/result storage |
| Classes | Fields, accessors, private names, generics, local inheritance (`super`, `abstract`, `instanceof`), `Error` subclasses, static fields/blocks, generator methods, `#x in v` | Non-local bases, static accessors, computed members, inherited static writes through a subclass (by its name or the `this` of a static method), static reads through `this` that a subclass redefines, static fields of a class held as a value, static methods that read `this` held as values |
| Closures | Shared mutable cells, TDZ, recursive groups, platform events kept past dispatch ([ownership](architecture.md#runtime-and-memory)) | Captures without owned representation |
| Data | Records, tagged/structural unions (key absent in one member and optional in another is absent in its empty slot, own once written `undefined`), arrays, tuples, dictionaries (fresh one read as key-union record spreads its entries; key-union record stored as struct of its keys becomes that struct), `Map`/`Set`, JSON documents (`Readonly` record alias stored as wrapped record), record accessors, `{}` identity tokens, phantom brands | Record conversions no single layout can hold; key absent in one union member while another may hold `null` or requires it and may hold `undefined`; mutation through erased native views |
| Async | Promises, async functions, `all`/`allSettled`/`race` over tuples and sync iterables | `Promise.any`, custom thenables, async iterables in combinators, runtime-sized resource construction |
| Generators | Sync and async generators, generator methods, `for...of`, `for await`, `yield*` over generators, iterators, and arrays | `next(value)`, a sync generator's `throw`, return payloads |
| Workers | Module workers (`new Worker(new URL(path, import.meta.url), { type: "module" })`), each its own realm; `postMessage`, `message` listeners, `MessageChannel`/`MessagePort`, `transferControlToOffscreen` | Classic scripts, shared memory (`crossOriginIsolated` is false; `SharedArrayBuffer` is absent) |

Rules:

- **Generation folds**: `const` literals, settled conditionals, inlined helper arguments, and generation-evaluated module constants fold at generation; folds reaching host APIs, clock, `Math.random`, or locale refuse.
- **Engine expando properties**: properties undeclared by a material, mesh, or transform node's pinned type are stored per object identity in its engine (absent until written; supports read, write, `in`, `delete`).
- **Module metadata**: `import.meta.url` is the package public root (`new URL(path, import.meta.url)` names a packaged file); `import.meta.env` holds production values (`BASE_URL: "/"`, `MODE: "production"`, `PROD: true`, `DEV: false`, `SSR: false`; other keys `undefined`); `import.meta.hot` is `undefined`.
- **Scheduling**: without a realm, timers and microtasks need no engine; RAF requires a Window repaint source.

## Standard library

| Area | Admitted |
| --- | --- |
| Numbers | `Math`, `Number` predicates, parsing, `toFixed`/`toPrecision`/`toExponential`/`toString`, `parseInt`/`parseFloat`/`isNaN`/`isFinite`, `**`, `BigInt` literals and arithmetic |
| Arrays | `Array.from`/`isArray`; `at`, `concat`, `copyWithin`, `entries`, `every`, `fill`, `filter`, `find`/`findIndex`/`findLast`/`findLastIndex`, `flat`/`flatMap`, `forEach`, `includes`, `indexOf`/`lastIndexOf`, `join`, `keys`, `map`, `pop`/`push`/`shift`/`unshift`, `reduce`/`reduceRight`, `reverse`, `slice`, `some`, `sort`, `splice`, `values` |
| Collections | `Map`, `Set`, `WeakMap`, `WeakSet`: construction, `get`/`set`/`add`/`has`/`delete`/`clear`, `forEach`, live `keys`/`values`/`entries` |
| Strings | `at`, `charAt`, `charCodeAt`, `concat`, `endsWith`/`startsWith`, `includes`, `indexOf`/`lastIndexOf`, `match`/`matchAll`, `padEnd`/`padStart`, `repeat`, `replace`/`replaceAll`, `slice`/`substr`/`substring`, `split`, case conversion, `trim`/`trimEnd`/`trimStart`, `String.fromCharCode`/`fromCodePoint` |
| RegExp | Literals and `RegExp` construction, `test`, `exec`, `replace` with callbacks, captured `split`; flags `g`/`i`/`u` only, no match `index`/`groups` |
| Intl | `Intl.NumberFormat(locale, options)` `format`, `toLocaleString` |
| Encoding | UTF-8 `TextEncoder`, `TextDecoder` `decode` |
| Objects | `keys`, `values`, `entries`, `assign`, `fromEntries`, `hasOwn`, `hasOwnProperty`, `propertyIsEnumerable`, `is`, `freeze`/`isFrozen`, spread, rest, `delete`, `in`, `for...in`; `defineProperty`/`defineProperties` on ordinary objects, functions, typed arrays and named array properties, and of a plain value on an array's elements and `length` or an engine object's writable member; `Object.defineProperty(globalThis, ...)` |
| JSON | `parse` (no reviver), `stringify` (`toJSON`, no replacer) |
| Date | `Date.now`, `Date.UTC`, time-value construction, UTC getters/setters, `setTime`, `toISOString`, `valueOf`; no local getters, component construction, or `Date.parse` |
| Functions | `call`, `apply`, `bind` |
| Errors | `Error`, `TypeError`, `RangeError` and their subclasses, `AggregateError`, each with its `cause`; `DOMException` |
| URL | `URL`, `URLSearchParams` (`get`/`has`/`set`/`delete`/`toString`), `URL.createObjectURL`/`revokeObjectURL`, `AbortController`, `AbortSignal.throwIfAborted` |
| Reflection | `Proxy` (`get`, `set`, `has`, `deleteProperty`, `defineProperty` traps; a handler with another refuses), `WeakRef` |
| Binary | `structuredClone` and message copies preserve cycles, aliases and view ranges; transferring an `ArrayBuffer` detaches the sender and its views. `ArrayBuffer` (`slice`, `isView`, `detached`), `DataView`, 8/16/32-bit integer/float/clamped typed arrays (`from`, `of`, array iteration and search methods, `copyWithin`, `fill`, `join`, `reverse`, `set`, `slice`, `sort`, `subarray`) |

- Array methods run on receivers of no static type (`JSON.parse(text).list.push(x)`), without a `thisArg`.

## Assets and I/O

- **Packaged URLs & inference**: reached URLs and base64 data package as assets ([CLI flags](development.md#core-workflow)). Runtime URLs require a finite inferred set of local files or literal-packaged HTTP(S) URLs; unknown keys and percent-encoded bodies refuse. Inference follows closed local `Map` registries (`set` / constructor entries), member and `push` writes, array callback parameters, awaited values, `Promise.all`, methods of call-built records, and dynamic-import exports.
- **Packaged JSON & generation-time data**:
  - Unwritten data read only from packaged JSON folds at generation.
  - Extra generation-known members omitted from a declared record type drop if that type is never enumerated, reflected, cloned, messaged, or passed to `unknown`/`object`/index-signature/external code; otherwise refuse.
- **`fetch` (application realm)**: absolute HTTP(S), method, string headers, body, static cache mode, `keepalive`, `signal`, streamed `body` reader. Known assets return packaged responses; `typeof fetch` wrappers forward runtime `RequestInit` (`signal`, `headers`). Refuses `Request` objects, teeing, and `Headers` iteration.
- **Byte streams (application realm)**: response bodies and `blob.stream()` pipe through `CompressionStream`/`DecompressionStream` (`gzip`, `deflate`, `deflate-raw`; zlib linked only when used); `new ReadableStream({ pull, cancel })`; `new Response(stream, { status, statusText, headers })`. Refuses pipe options, `pipeTo`, other transforms, writable sides, `start`/strategy sources, and non-stream `Response` bodies.
- **IndexedDB**, clipboard `readText`/`writeText`, and `crypto.subtle.digest` are admitted; WebSocket, `XMLHttpRequest`, and `EventSource` refuse.
- **Web Storage**: `getItem`/`setItem`/`removeItem` (64 MiB per entry; `clear`/`length` refuse). `localStorage` persists in host preferences; `sessionStorage` lives in process memory (survives realm recreation, no disk/quota, absent in worker realms).
- **Draco & KTX**:
  - `setDracoBaseUrl` must be generation-known before compressed loads (arguments may spread a closed generation-evaluated tuple).
  - KTX1 picks a device-supported BC/ASTC candidate. `loadKtx2Texture2D` packages pinned-decoder compressed mip chains per known URL (selecting linear/sRGB; unsupported native formats refuse).
  - Object URLs (`URL.createObjectURL(blob)`): `loadTexture2D` decodes blob bytes; `loadKtx2Texture2D` matches packaged KTX2 bytes from a fetched file or zip member (rejects others). Realms settle both as promises.
- **Splatting & MeshLoD**:
  - `loadGaussianSplatStream` runs the lowered pinned streaming library on the WebGPU-subset device (numeric budgets, `signal`; `enableGaussianPointSplatting`/`disableGaussianPointSplatting`; `splatsData`/`updateData` require equal counts).
  - Splat clouds of every registered scene draw and pick; a depth-only, temporal anti-aliasing source or split-linear pass of a scene with clouds refuses.
  - `loadMeshLoD` (instances, scene, setters, diagnostics) runs the lowered pinned library over packaged `.mlod` or HTTP(S) range requests (meshopt pages, GPU selection, pinned PBR over `PbrMaterialProps`, `request.fetch` as `typeof fetch`; in-memory sources refuse).
- **Environments, baking & particles**:
  - HDR (pinned GGX prefilter), DDS, `.env`, baked BRDF LUT, static local probes, procedural sky; live probe rebuilding refuses.
  - Closed Chromium producers bake canvas pixels/atlases; CSG2 bakes identity-transform boxes/spheres.
  - Node particles: frozen/baked sets, Sprite2D sheets, native pure-2D graphs with live and frozen systems, emitter providers; provider-backed beside generation-only sets, dynamic emission shapes, and post-registration texture/blend changes refuse.

## Engine and frame loop

- **Engine & surface**: one engine per entry (rebinding an engine alias refuses). `createSurface` takes a retained canvas or a runtime-tag Window document lookup (selects Window realm; throws if not a canvas). `msaaSamples`: `1` or `4` (other constants refuse).
- **Sizing & DPR**: native loops own extent refresh; `resizeEngine` runs pinned `resizeSurface` on an application realm's DOM canvas. Application realms size the DOM canvas backing store only via `resizeSurface` (client box, `devicePixelRatio` or global getter, `maxDevicePixelRatio`) at `createEngine`, `resizeEngine`, and frame head; windows keep native density and composite scaled. An interactive Window opens at its size in CSS pixels, within nine tenths of the display's usable area; bounded runs keep the requested pixels. `maxDevicePixelRatio` must be static, and at least 1 without a realm (desktop stays DPR 1).
- **Window globals**: `Object.defineProperty` getters may redefine `devicePixelRatio`; a `fetch` replacement is erased as loading instrumentation; writing/defining other host properties refuses. Program-declared global members become Window realm state where writable outside ruled-out branches (via the global, a typed alias, or an open type `unknown`/`object`/index-signature once passed as one); deletions write nothing; otherwise absent.
- **Lifecycle & recovery**:
  - Device recovery rebuilds GPU resources from CPU owners (GPU-only storage buffers lose contents); scene strategy only (sprite, text, effect, and frame-graph contexts refuse with the pin's message). Registers before `startEngine` in entry, or anywhere in an application realm.
  - `startEngine` inside a block (`catch`, branch, entry rejection handler) requires an application realm.
  - After `stopEngine`, no frame renders and the canvas retains its last image for pending captures.
- **Records read whole**: a node's transform, a camera's vector and `scene.imageProcessing` are the record's own object: stores through an alias reach it (tone-mapping stores through one throw). Colours and drifts the native record keeps as plain numbers read as frozen copies.
- **Timing, compute & handedness**:
  - GPU task timing refuses TAA, screen-space, and pass-less copy tasks, and on SDL_GPU also colour/post-process tasks in frames containing TAA.
  - Compute: generation-known WGSL, `f32`/`u32`/`i32` writers (no `f16`), uniform/storage buffers, textures, samplers. Six-layer storage views with cube sampling require Dawn or patched SDL D3D12/Vulkan/Metal.
  - Right-handed programs (`babylon-lite-rh`) fold the pin's right-handed bodies and pipeline front faces.

## Cameras and input

- ArcRotate, Free and Geospatial cameras, orthographic projection, viewports, and SDL controls are live; `attachControl` variants keep independent attachments.
- ArcRotate limits read back as `setCameraLimits` wrote them (`undefined` until set).
- `shouldHandlePointerDown` receives the press's `PointerEvent` (mouse or touch) in DOM spelling.
- Window realms route keys to camera controls after a primary press focuses the canvas.
- Escape in page fullscreen is the page's key and leaves the window fullscreen. On a desktop an F11 the page does not cancel enters or leaves fullscreen, as `document.fullscreenElement` and `fullscreenchange` tell.
- `attachGeospatialControls` runs the pinned drag, tilt, wheel, pinch, keyboard and double-click fly-to with every option, and `flyGeospatialCameraToAsync` flies with or without them; the controls refuse high-precision matrices.
- Parented cameras, high-precision matrices, and floating origin refuse public matrix caches; post-setup orthographic plane writes refuse.

## Platforms

Backends: [backends](backends.md#backend-comparison). Build commands: [Android](development.md#android), [iOS](development.md#ios). Open qualification: [TODO](../TODO.md#qualification).

| Platform | Runtime limits |
| --- | --- |
| Android | ARM64/x86_64 APKs, API 28+ (retained UI 29+), landscape immersive fullscreen, Back exits; multiple native windows unsupported |
| iOS | iOS 16+, SDL UIKit, landscape fullscreen at native density or `maxDevicePixelRatio=1` without a realm (other caps refuse) |

## Loading

| Format | Limits |
| --- | --- |
| glTF | Contiguous `FLOAT` `MAT4` inverse binds; contiguous animation accessors; fixed light capacity; raw bytes self-contained; orthographic cameras, separate/distinct-image ORM composition, and source albedo reads with `KHR_texture_transform` refuse |
| `.babylon` | Parented meshes/nodes, Standard materials, point lights, cameras; no `maxMeshes` |
| Closed collectors | No rest/default parameters, early `break`, or instanced/splat producers |

- `enableGltfCameras` and `enableGltfCpuTangents` must precede loading.
- `updateTexture2DFromPixels` and `queue.writeTexture` write `createTexture2DFromPixels` textures; other sources, fractional/out-of-bounds regions, and sprite-atlas-copied texels throw; other runtime texture uploads are unsupported.
- `loadGltf(engine, await response.arrayBuffer())` loads the fetched packaged file (GLB or `data:` URIs, including in application realms). `decodeAudioData` on such a read links only that file's decoder.
- Other `Blob`/`ArrayBuffer` bytes load at run time (`gltf-runtime-loader.ts`): self-contained GLB, triangle lists with NORMAL, core and unlit materials, texture transforms, emissive strength, quantization, morph targets, extras. Every other entry of the pinned feature registry (skins, animations, sparse accessors, compression, material layers, lights, variants), second-UV textures and a load after `enableGltfCameras` throw by name.
- `exportSceneAsGlb` writes meshes, transform nodes, core, unlit and emissive-strength materials, lights and the scene camera. Thin instances, glTF animation groups, other `KHR_materials_*` layers, textures held only on the GPU, meshes parented to a non-node object and lights or cameras parented to a loaded asset throw by name.
- A function returning `loadGltf(engine, new Blob(...))` over closed data (typed arrays, `JSON.stringify`, `btoa`), with `engine` read nowhere else, executes at generation and packages its document.
- Runtime-URL, conditional, or repeated out-of-order `loadGltf` profiles its documents (each composes once, rows announced by path; runtime URLs skip documents missing a buffer or image). A cloned glTF root held as `SceneNode` validates at run time for `createHierarchyInstancePool`.
- `loadTexture2D` accepts runtime string-literal-union address modes. `getOrCreateSampler` keys like the pool (no comparison, LOD floor, or W mode); a render-target texture's `sampler` write binds in shader materials.
- `KHR_texture_basisu` packages from external URIs or embedded buffer views; loaded albedo reads retain the pinned extension's texture identities; material extensions run as pinned features.

## Meshes and hierarchy

- Data mesh creation/replacement accepts numeric buffer views; retained CPU streams preserve aliases. Attribute uploads (position, normal, colour, tangent, UV) accept runtime mesh loops (GPU buffers only).
- Reached builders, data factories, lines, CSG, and thin instances with admitted options. `createLines`/`createLineSystem` take static or runtime `Vec3` points and colour rows and construct at run time; `updateLineSystem` replaces them from anywhere, frame callbacks included.
- Thin-instance pools refuse compute or geometry-output tasks; device recovery registration is admitted but recovery fails explicitly while thin-instance GPU buffers remain owned.
- Mesh `parent` accepts meshes, transform nodes, lights, or `IWorldMatrixProvider` records (polled per frame); transform nodes parent only to transform nodes. Scene writes to imported nodes load the pin's glTF hierarchy (animated/morphed assets, punctual lights, and cameras then refuse).
- `mesh.skeleton`/`morphTargets` presence reads loader facts; a `skeleton`'s or `vat`'s `joints1Buffer`/`weights1Buffer` are null and its other members refuse; `container.entities` is a node list (runtime documents verify a sole root). An `AssetContainer` may be an object the program makes (a literal or a class instance): each add or removal reads its entities, clear colour, camera and animation groups. Removing a container, loaded or made, detaches its entities, camera, animation groups, tick and loader features. An `any` or a union is added and removed as the entity it holds; a light removed outside run order and a shadow generator removed without its light refuse. `container.animationGroups`, `cameras`, `skeletons` and `flowGraphs`, and `scene.animationGroups`, are one array each, shared with the engine. `scene.meshes` and `scene.lights` are one live array each that `addToScene` and `removeFromScene` alone change: another write refuses, a TypeError where only the run shows it (`scene.lights.push(light)` and `scene.lights.length = 0` are spelled). `scene.clearColor` is the object the program stored. Transform-node `worldMatrix` preserves local/world buffer identity and lazy subtree invalidation (including via stored `SceneNode` handles).
- `setMeshOpacity` (Standard/PBR): `< 1` draws in transparent pass per pinned alpha policy; `0` skips colour draws while casting shadows; crossing `1` rebuilds the render plan (explicit tasks keep their binding unless `enableRenderTaskMeshRefresh` tracks the mesh without override). Node/shader materials `< 1` throw pinned errors; MeshLoD and other targets refuse.
- Meshes removed from their last scene retire ([fidelity](fidelity.md#semantic-contract)); re-adding or cloning refuses.

## Materials

- **Lights & area lights**:
  - Position/direction component writes and `.set(...)` preserve the selected light; `_bumpLightVersion` is callable and invalidates shadow refresh gates.
  - Clustered point/spot lights and containers are storable in records/arrays; scalars and retained position/diffuse/direction tuples are mutable (`markClusteredLightContainerDirty` publishes); populate lights and meshes before attaching; capacity and point/spot layout stay fixed.
  - Rectangular area lights (`createRectAreaLight`, `enableRectAreaLights`): solid emission lights PBR and Standard receivers (Standard `roughness` feeds LTC); `processAreaLightTexture` over a generation-known `loadTexture2D` runs at generation (per-scene area mode: none/solid/textured, emission snapshot tracks changes). Unprocessed `emissionTexture`, area shadows, Node lighting in an area scene, and layered PBR BRDF under a reaching area light refuse at run time with pinned messages.
  - Light `parent` may be a mesh, transform node, or imported root; `light.rotationQuaternion.set` composes with its transform.
- **Standard, PBR & Grid**:
  - PBR (clearcoat, sheen, iridescence, anisotropy, transmission), Standard, Grid, shader, and node materials.
  - PBR writes accept materials narrowed by `isPbrMaterial`. `createPbrMaterial()` allows omitted options (pinned defaults); `baseColorTexture` accepts loaded, solid, pixels, or stored file textures before registration or after `startEngine`/in callbacks (binds at next `rebuildMaterial`, as does `normalTexture` on materials created with one).
  - Parallax occlusion (`setPbrParallaxOcclusion`, `setStandardParallaxOcclusion`): pinned validation/uniforms over RGBA8 loaded or pixels height textures (others throw); later updates apply at `rebuildMaterial` (PBR scalars also at `markMaterialUboDirty`). `setStandardBumpTexture` takes any stored texture or `null`.
  - Bent normals: unconditional `enableBentNormals()`; `bentNormalTexture` writes precede registration and draw nothing without it, or enabled once every scene is registered. Enabled between two registrations, or where a registered scene may compose a material again, it refuses.
  - `setPbrAlphaCutoff`: static cutoff on created materials before registration; refuses on `alphaBlend`.
- **Rebuilds**: `rebuildMaterial` on a registered scene rebuilds drawing mesh rows at the next frame (including views unless `rebuildViews: false`; returns a promise when a PBR mesh rebuilds; timing vs pin: [fidelity](fidelity.md#semantic-contract)). `rebuildFrameGraph` outside setup and other post-binding replacements refuse; direct factor-array writes do not bump UBO versions.
- **Shader materials**:
  - Up to 16 vertex/fragment 2D/array sampler pairs, storage buffers, runtime-named `setShaderUniform`. Runtime resource replacements refresh shared GPU bindings; render-target colour and sampled depth textures rebind per draw.
  - Template text and plugin `getCustomCode` execute at generation with scalar or fresh literal-data args (reaching host/engine APIs, `this`, module `let`, clock, or random refuses; retained objects stay native). A stage text builder's `toFixed(n >= 1)` or `toExponential` on a runtime number/tuple/record lifts to a material `f32` uniform inside function bodies or module-scope `const NAME: f32 = <number>;` (also inside function-literal stages when whole text lifts); other positions/reads/integer spellings refuse.
  - `attributes`/`samplers` lists may be generation-settled local push lists, closed generation calls, or spreads of a local array-literal function (runtime args read once; defaults read callee params). Static descriptor arrays accept closed ECMAScript calls/callbacks.
  - Pipeline/options: `depthBias`, `depthBiasSlopeScale`, `depthOnlyFragment`, WGSL `@interpolate`, static `blend` (every operation; `zero`, `one`, `src-alpha`, `one-minus-src-alpha`, `dst`, `dst-alpha`), conditional option spreads (≤ 64 static variants; effectful predicates or conflicts refuse), nullish declarations use pinned empty defaults (including absent retained fields/getters), defaultless `mat4x4<f32>` uniform binds the system matrix, `screenSize` uses pass dimensions, reads of `scene.view`/`scene.viewProjection`/`scene.vEyePosition`.
  - Entry/interface/instances: fragment entries may return void; vertex entries may return `@builtin(position) vec4<f32>` directly; interface structs admit 32-bit signed/unsigned scalar/vector fields (incl. flat integer varyings); instance inputs follow mesh buffers and `useThinInstanceColors` (incompatible layouts refuse; unknown material selections validate recorded shader/mesh lanes).
  - Views, flags & shadows: `createStandardNoColorMaterialView` works in runtime pass loops; depth-only tasks use each material's pipeline (`depthOnlyFragment` discards). `needAlphaBlending`/`depthWrite` read shader factory flags (`undefined` on other families). Alpha-to-coverage works on Standard/PBR/shader, and on a material the run picks among them (`NodeMaterial` refuses). `enableShaderMaterialUniformCaching` uploads only the uniform slots whose value was set. Storage uploads preserve typed-array/`DataView`/`ArrayBufferView` byte ranges. `setShadowCasterMaterial` binds alternate casters (PCF/CSM caches shader no-color views and follows override chains; shader ESM views unsupported).
- **External video textures**: closed zero-parameter producer before engine start.
- **Node materials**: closed NME graphs; live scalar input writes; vector writes and topology changes refuse. Geometry MRTs require static packed `FLOAT` attributes.
- **Material plugins**: explicit enablement and constant priorities; priority mutation and dynamic shader signatures refuse. WGSL composed from the canvas size or the camera `fov` holds the configured window's and the program's one stored value; a run that reads another throws at the plugin store. `material.plugins` reads as undefined on a material without plugins and throws on one with a composed list, outside the append `[...(material.plugins ?? []), plugin]`, which keeps the textures and uniform writers of the earlier plugins. A list stored through a value typed `any` reads back; drawing its PBR or Standard material throws.

## Animation and deformation

- glTF `LINEAR`/`STEP`/`CUBICSPLINE`, TRS, skins, morphs, material/light/visibility pointers, masks, weighted/additive mixing.
- Property tracks: numeric leaves, linear/step; easing callbacks refuse. Autonomous managers cannot coexist with a persistent application RAF loop.
- GPU skinning, storage morphs, VAT, thin instances. Direct morphs allow one pre-start attachment per mesh.
- `setVatTime` writes the VAT clock lane until the handle's next `play`/`update`.
- `createVatBakeResults` uploads prepared VAT payloads with pinned checks; bakes are storable handles (counts, clips, bone captures read natively; `texture` is not lowered).

## Sprites, picking, flow graphs, gizmos

- **Sprites & billboards**: Sprite2D, billboards, atlases, Y-sort. Mixed transparent draws tied in depth/order or without a camera refuse. Capacities ≤ 4,294,967,295; 32-bit buffer sizes. `addBillboardSystemToScene`, `addDepthHostedSpriteLayerToScene`, and `addTextRenderableToScene` add once per scene (draw after initial scene build, or after the next frame boundary when added to a built scene); removal, snapshots, and subscriptions unsupported.
- **Picking**:
  - `createPickingRay` needs no GPU picker; detailed picks skip thin instances, billboards, and splats.
  - `pickAsync`: per-mesh filter predicate; `ignore` skips a mesh, a `thinInstanceIndex`, or a `thinInstanceRange` with `start` and `count`.
  - `discard` rules: key, WGSL, and storage layout fold at generation (literals, constants, conditionals, or model run with opaque engine values) into pinned pick shaders; writes through aliases to projected metadata and conflicting rules for one key refuse. `disabled` and per-mesh/pick storage `data` stay live (`null` draws unruled). `worldAdjustWgsl`, `vertexData`, or vertex-visible storage selects the advanced pipeline; `vertexData: "uv2"` and rules on skeleton/morph projections refuse.
  - Regular and thin VAT meshes pick through their baked pose, including detailed picks and live discard rules. Results expose `thinInstanceIndex`, `faceId`, `distance`, and `pickedMesh` (runtime-checked against the entry engine when stored/awaited).
- **Flow graphs (`KHR_interactivity`)**: `SceneReadyEvent`, `OnSelect`, `Sequence`, `Get`/`SetVariable`, `Get`/`SetProperty`, arithmetic, `Abs`, `Floor`, `LessThan`, `Clamp`, `Combine`/`ExtractVector2`; others refuse.
- **Gizmos**: display, bounding boxes, rotation editing; no bounding-box or scale drags.

## Physics

Bullet: bodies, shapes, aggregates, masks, triggers, raycasts, floating origin, character control, thin-instance bodies.
Constraints: ball/socket, distance, hinge, prismatic, lock, slider, six-DOF with inline limits.
Refuses: springs, motors, inertia orientation, thin physics with floating origin, triangle children in containers.
Heightfields require square ground grids. Contract: [physics](fidelity.md#physics-contract).

## Audio

- LabSound/SDL3 via the Lite audio engine (`createAudioEngineAsync`, `unlockAudioEngineAsync`, `disposeAudioEngine`).
- `audioContext`: buffer source, gain, oscillator, biquad filter, panner, stereo panner nodes; buffers (`createBuffer`, `getChannelData`), `decodeAudioData`, `connect`/`disconnect`, `AudioParam` scheduling (`setValueAtTime`, linear/exponential ramps, `cancelScheduledValues`), `start`/`stop`. Analyser, delay, compressor, convolver, worklets, `setTargetAtTime`, `setValueCurveAtTime`, and `OfflineAudioContext` refuse.
- `MediaStream`: canvas capture, audio graph sources and destinations, Lite engine taps, track lists, lookup, cloning, enable and stop. No recording encoder: `MediaRecorder.isTypeSupported` returns false and construction throws `NotSupportedError`.
- `createSoundSourceAsync`/`disposeSoundSource` route program-built nodes to master output.
- Limits & refusals: `PannerNode` is equal-power (`"HRTF"` refuses: no HRTF data packaged); buffer sources loop whole buffers only (`loopStart`/`loopEnd` or loop with duration throws at `start`; changing `loop`, or a looping source's points, after `start` throws); media elements outside the supported video path refuse.

## Shadows and navigation

- **Shadows**: PCF spot/directional, ESM directional, CSM. Directional fits use world bounds of active thin instances (empty/parked pools contribute none). Generators and caster lists prepare without scene scheduling; `registerSceneWithShadowSupport` activates passes; empty registered caster lists clear the map. `enableCsmStaticCache` (awaited before registration) caches static casters per layer before dynamic draws with pinned refit gate, per-frame cascade budget, and `cascadeCoveragePadding`.
- **Recast/Detour**: solo and obstacle tile-cache builds, crowds, obstacles; runtime `maxObstacles`/`tileSize` dispatches both arms behind pinned logic; tiled builds without obstacles and off-mesh connections in tile caches refuse (at run time when dynamic).
- **Navcat**: pinned `navcat*.ts` and vendored navcat/mathcat TypeScript compile as program code ([architecture](architecture.md#compiler-invariants)).

## Frame graph and post-process

- Also: screen-space reflections, volumetric fog and fog volumes, `captureScreenshot`, depth pyramid (its `source()` is called once per frame, after the frame's callbacks). A fog option that chooses a shader (light `falloff` and `shadows`, clustered `falloff`) and a mipmap `filter` are known at generation, or refuse. The settings, selected lights and program sources of a fog are checked at each frame, and the options of screen-space reflections when the pin checks them; an invalid one throws the pin's error.

- **Tasks & targets**: ordered targets and tasks (`addTask`, `addTaskAtStart`, `addMeshToTask`), MRTs, blits, MSAA resolve. `RenderTask.enabled` gates execution beside `executionEnabled`; base `Task` is storable and task names accept another task; optional `rst` is absent when unset (other target options refuse it). `RenderTargetTextureResult` is storable and generic-parameterizable (`<T extends RenderTargetTextureResult>`); `??` preserves each operand's engine. Runtime `samples` (1 or 4) and `undefined` (unset) options are admitted; `depthCompare`/`depthClearValue` accept pinned defaults only (explicit `depthCompare` overrides `ShaderMaterial`). `scene.surface` requires a known primary-surface scene; scene-less `FrameGraphContext` refuses in application realms. Private `_width`/`_height` read through a cast returns the live swapchain backing store (other targets refuse).
- **Overlays**: `createOverlayScene` / `createUtilityLayer` load `rt`, resolve optional `rst`, and clear depth after base frame graph (tasks publish via `config`; default producer `scene.defaultRenderTask`); auxiliary-surface bases and TAA refuse.
- **Live task builds & `_tasks`**: `buildFrameGraphTask(getFrameGraph(scene), task)` records live render/effect tasks (refuse to execute before recording), SSAO tasks, or copy tasks (source resolves per execute). Private `FrameGraph._tasks` admits only `indexOf` + `splice(i, 1)` removal of a task.
- **Disposal & effect wrappers**: render/effect `dispose()` releases owned targets (never swapchain); executing a disposed task refuses. An effect task's `record`/`dispose` read, replace and call, through `Task` storage too (another kind there throws); those of any other task refuse, a called render-task `dispose` aside. Disposing a scene releases every task's own targets.
- **TAA & geometry velocity**:
  - TAA: one scene, explicit Standard color tasks, engine-format color, `depth24plus-stencil8`, single-sample inputs, created before registration .
  - `enableGeometryVelocity(task, { previousDepth })` (unconditional before registration): task PBR views and all Standard `LINEAR_VELOCITY` views write material-point velocity (previous world, bones, morph weights; previous view depth in Z); unchanged packed world moves nothing. Without it, `LINEAR_VELOCITY` preload loads previous bones/morphs once skinned/morphed meshes exist (building a deformed Standard view earlier refuses).
- **Transmission grabs**: `enableRenderTaskTransmission` (`linear: false`, non-swapchain task) splits before transmissive transparent draws (`copyCount`) to grab `rt` colour and optional `grabDepth` (`depth ?? rt`, incl. geometry/overlay depth; `null` if none; MSAA averages colour and takes depth sample 0). Enable depth/MSAA grabs before recording; `grab.texture`/`depthTexture` read live for `setShaderTexture`. Per-task linear arm refuses; automatic scene transmission cannot retarget shared colour.
- **Post-process & effects**:
  - Contact shadows, one-bounce GI, `createScreenSpaceAmbientOcclusionPostProcessTask`, `EffectWrapper`/`EffectRenderer` (bounded layouts; blend with every operation over `zero`, `one`, `src-alpha`, `one-minus-src-alpha`, `dst`, `dst-alpha`; custom vertices refuse).
  - Unwritten `const` helper fragments may select finite variants from boolean or string-literal-union inputs re-read unchanged at the wrapper (unbounded text refuses).
  - Effect textures: solid/pixel/render-target, 2D float or depth layouts (scene frame graphs sample depth via `textureLoad`). Samplers: `filtering`, or `comparison` over `viewDimension: "2d-array"` depth (`getCsmReceiverTexture` only, in scene frame-graph effect tasks).
  - `setEffectTexture` accepts solid, pixel (incl. cached; preserves sampler/sRGB, identity, live region writes), or render-target textures (frame-graph effect tasks only, via texture's `sampler`) by name or index, with live kind switches.
  - Image processing: `exposure`, `contrast`, `toneMapping`, `toneMappingEnabled`.
- **XeGTAO (`createSsaoTask`)**: perspective/orthographic cameras, all qualities, geometry view normals or depth reconstruction, temporal reconstruction with `velocityTexture` (`velocityHasPreviousDepth`), `resetSsaoTemporal`, `enableSsaoHalfResolution`, `enableSsaoMotionPruning`, live `enabled`/`radius`/`intensity`/`historySamples`. Live `quality`, `normalTexture` (one attachment or none), `temporal.enabled`, pruning `enabled`, and runtime normal inputs compose all selected modes. `enablePbrSsao` feeds diffuse IBL in the task camera's PBR color passes (alpha-tested discard preserved in non-color passes). Computed setting keys require a string-literal type.

## Text

Font parsing, shaping, and packing run at generation; live layout runs over the packaged repertoire. `updateTextData`
(`reset`/`addRun`/`removeRun`/`replaceRun`) and `updateDefaultTextData` are live. Renderable text requires one text-only
default scene with a static `FreeCamera` or supported `ArcRotateCamera`. User glyph storages refuse.
