# Features

Admitted source surface and its limits. Anything else refuses at generation or throws at an explicit
runtime check. There is no JavaScript interpreter or dynamic module loader.

## Language

Throws retain Error identity and string values through catches, rethrows and promise reactions.
Other thrown values are unsupported.

| Area         | Admitted                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Refuses                                                                                                                                                                                                                                                          |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Modules      | Named/namespace imports, re-exports, local TS/JS, `?raw`, JSON files, literal `import()`, ordered initialization                                                                                                                                                                                                                                                                                                                                                      | `namespace` bodies, runtime-selected modules, top-level await in lazy modules, a read `var` in lazily imported modules, writes through `N.member`, enum objects as values, dependencies on the entry                                                             |
| Control flow | All statements, labels, switch fallthrough, try/catch/finally (also suspending), function-scoped `var`, for-in/of into existing targets and assignment patterns                                                                                                                                                                                                                                                                                                       | Cleanup across `startEngine`; labeled jumps out of statically unrolled loops; a `var` read while it may be undefined and its type excludes undefined; a `var` redeclaring a parameter                                                                            |
| Functions    | Generics, defaults, rest, destructuring, recursion, `call`/`apply`/`bind`, function objects with properties, signature-selected function arms in data unions, extra arguments evaluated and ignored, console methods as values (output erased, as at a call)                                                                                                                                                                                                          | Unresolved type arguments, stored generic `this`, Arguments mutation, narrowing a stored function's signature, function unions without matching parameter/result storage, class method values (`c.m`, `c.m.bind(c)`), binding dynamic `this`                     |
| Classes      | Fields, accessors, private names, generics, local inheritance (`super`, abstract, `instanceof`), Error subclasses, static fields/blocks, generator methods, `#x in v`                                                                                                                                                                                                                                                                                                 | Non-local bases, static accessors, private names redeclared in subclasses, inherited static writes through a subclass, generic or mixed-type fields in a stored hierarchy, an observable copy in a record type of two classes' instances, or of one and a record |
| Closures     | Shared mutable cells, TDZ, recursive groups, platform events kept past their dispatch                                                                                                                                                                                                                                                                                                                                                                                 | Captures without owned representation                                                                                                                                                                                                                            |
| Data         | Records, tagged/structural unions (a key one member lacks and another declares optional is absent in its empty slot, and own once written `undefined`), arrays, tuples, dictionaries (a fresh one read as a key-union record, which spreads its entries; a key-union record stored as a struct of its keys is that struct), Map/Set, JSON documents (a `Readonly` record alias stored as the record it wraps), record accessors, `{}` identity tokens, phantom brands | Record conversions no single layout can hold; a key one union member lacks while another may hold `null`, or requires it and may hold `undefined`; mutation through erased native views; identity comparison of unnamed literals                                 |
| Async        | Promises, async functions, `all`/`allSettled`/`race` over tuples and sync iterables                                                                                                                                                                                                                                                                                                                                                                                   | `Promise.any`, custom thenables, async iterables in combinators, runtime-sized resource construction                                                                                                                                                             |
| Generators   | Sync generators and generator methods, `for...of`, `yield*` over generators, iterators and arrays                                                                                                                                                                                                                                                                                                                                                                     | Async generators, `for await`, `next(value)`, `throw`, return payloads, yield in finally                                                                                                                                                                         |
| Workers      | Module workers (`new Worker(new URL(path, import.meta.url), { type: "module" })`), each its own realm; `postMessage` of structured clones both ways, `message` listeners; `transferControlToOffscreen`                                                                                                                                                                                                                                                                | Classic scripts, `structuredClone`, `MessageChannel`/`MessagePort`                                                                                                                                                                                               |

Rules:

- A value whose checked type is exact (a number, a string, a boolean, a bigint) is held unboxed. An object literal,
  array, `Map`, typed array or class instance whose every use native code spells (its fields and elements, its
  class's methods, the array, map and typed-array operations it lowers, direct calls) is held natively: a struct, a
  typed array or a typed map. Literals held together are one struct of all their fields, a field absent where a
  literal lacks it, unless their keys are read; a key whose type names fields reads and writes those fields. A struct's
  field holds a native value, a primitive, an engine object or a dynamic value, as its stores give; a struct reference
  to none is the absent value its place's type admits. Array literals of a tuple type read and written only at constant
  indices are a struct of their elements. A field's undefined first value the constructor stores over before code can
  read it is never stored. A closure only called and passed on, reading no `this`, is held as its captured cells
  and called directly. A place whose type also admits `undefined`, or `null`, but not both, holds such a value or
  none (`std::optional`; a struct reference is none itself). Any other value is a dynamic value: an object is one
  allocation with a runtime shape (its property names and slots); a property access goes through the shape, with an
  inline cache at its site.
- A function of numbers that builds a string from them alone remembers its recent results.
- Operands evaluate left to right; one a later operand may change is read into a temporary first.
- Generation-known positions fold through `const` literals, settled conditionals, inlined helpers' arguments and module
  constants run at generation. A fold reaching the host, the clock, `Math.random` or the locale refuses.
- A property the pin's type of a material, mesh or transform node does not declare is the program's own: each object
  keeps it by identity in its engine, absent until written, for reads, writes, `in` and `delete`.
- `import.meta.url` is the package's public root (`new URL(path, import.meta.url)` names a packaged file);
  `import.meta.env` refuses.
- Without a realm, timers and microtasks need no engine; RAF needs a Window repaint source.
- A construct the compiler does not lower refuses at its site;
  [`tools/ir-inventory.mjs`](development.md#sizing-a-capability-before-implementing-it) lists an entry's refusals.

## Standard library

| Area        | Admitted                                                                                                                                                                                                                                                                                                                                                     |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Numbers     | `Math`, `Number` predicates, parsing and `toFixed`/`toPrecision`/`toExponential`/`toString`, `parseInt`/`parseFloat`/`isNaN`/`isFinite`, `**`, BigInt literals and arithmetic                                                                                                                                                                                |
| Arrays      | `Array.from`/`isArray`; `at`, `concat`, `entries`, `every`, `fill`, `filter`, `find`/`findIndex`/`findLast`/`findLastIndex`, `flat`/`flatMap`, `forEach`, `includes`, `indexOf`/`lastIndexOf`, `join`, `keys`, `map`, `pop`/`push`/`shift`/`unshift`, `reduce`/`reduceRight`, `reverse`, `slice`, `some`, `sort`, `splice`, `values`; one-argument callbacks |
| Collections | `Map`, `Set`, `WeakMap`, `WeakSet`: construction, `get`/`set`/`add`/`has`/`delete`/`clear`, `forEach`, live `keys`/`values`/`entries`                                                                                                                                                                                                                        |
| Strings     | `at`, `charAt`, `charCodeAt`, `concat`, `endsWith`/`startsWith`, `includes`, `indexOf`/`lastIndexOf`, `match`/`matchAll`, `padEnd`/`padStart`, `repeat`, `replace`/`replaceAll`, `slice`/`substr`/`substring`, `split`, case conversion, `trim`/`trimEnd`/`trimStart`, `String.fromCharCode`/`fromCodePoint`                                                 |
| RegExp      | Literals and `RegExp` construction, `test`, `exec`, `replace` with callbacks, captured `split`                                                                                                                                                                                                                                                               |
| Intl        | `Intl.NumberFormat(locale)` `format`                                                                                                                                                                                                                                                                                                                         |
| Encoding    | UTF-8 `TextDecoder` `decode`                                                                                                                                                                                                                                                                                                                                 |
| Objects     | `keys`, `values`, `entries`, `assign`, `fromEntries`, `hasOwn`, `is`, `freeze`/`isFrozen`, spread, rest, `delete`, `in`, `for...in`; `Object.defineProperty(globalThis, ...)`                                                                                                                                                                                |
| JSON        | `parse` (no reviver), `stringify` (`toJSON`)                                                                                                                                                                                                                                                                                                                 |
| Date        | `Date.now`, `Date.UTC`, time-value construction, UTC getters and setters, `setTime`, `toISOString`, `valueOf`                                                                                                                                                                                                                                                |
| Functions   | `call`, `apply`, `bind`                                                                                                                                                                                                                                                                                                                                      |
| Errors      | `Error`, `TypeError`, `RangeError`, `AggregateError`, `DOMException`, Error subclasses                                                                                                                                                                                                                                                                       |
| URL         | `URL`, `URLSearchParams` (`get`/`has`/`set`/`delete`/`toString`), `URL.createObjectURL`/`revokeObjectURL`, `AbortController`, `AbortSignal.throwIfAborted`                                                                                                                                                                                                   |
| Binary      | `ArrayBuffer` (`slice`, `isView`), `DataView` getters, the 8-, 16- and 32-bit integer, float and clamped typed arrays (`from`, `of`, `copyWithin`, `fill`, `includes`, `indexOf`, `join`, `set`, `slice`, `subarray`)                                                                                                                                        |

- Numeric typed-array and numeric-view indexed `??` reads preserve missing-slot presence and lazy fallbacks.
- Typed-array iteration retains its buffer owner and yields numbers read when each element is visited.
- Array `slice` on parsed documents and native array views copies outer slots and preserves nested identities.

## Assets and I/O

- Reached URLs and base64 data become packaged assets. `--public-dir` maps deployment-relative assets,
  `--public-url` serves unmapped root-relative ones, `--site-url` sets the base (default `http://localhost/`);
  registry scenes use the pinned `lab/public`. Runtime asset URLs require a finite inferred candidate set: local
  files, or absolute HTTP(S) URLs packaged as their literals are; unknown keys and percent-encoded bodies refuse.
  Inference follows closed local Map registries (`set` calls or constructor entries), member and `push` writes, array
  callback parameters, awaited values, `Promise.all`, the methods of a record a call built and a dynamic import's
  exports. The JSON of a packaged response reads as the document the package holds; a call handed that document
  (a merge over defaults) is run at generation for the strings its result holds. A document member of a number or
  boolean type that every run reads alike (the defaults a failing load returns included) reads as that constant,
  where every source holds a value of that kind and no write in the program replaces a member on the way once its
  record is built. `const x = await f()` nothing writes through binds the plain data a generation run of `f` settles
  to when every fetch of that run reads a packaged file; the call still runs natively. A generation-known member a
  declared record type lacks is dropped where no value of that type is ever enumerated, reflected on, cloned, messaged
  or handed to an `unknown`/`object`/index-signature slot or to code the program does not hold; elsewhere it refuses.
- `fetch` (application realm): absolute HTTP(S), method, string headers, body, static cache mode, `keepalive`, `signal`; streamed
  `body` reader. Known asset fetches use packaged responses. A `typeof fetch` wrapper forwards its runtime `RequestInit`
  (signal, headers). Request objects, teeing and Headers iteration refuse.
- Byte streams (application realm): response bodies and `blob.stream()` pipe through `CompressionStream` or
  `DecompressionStream` (gzip, deflate, deflate-raw; zlib linked only where constructed); `new ReadableStream({ pull,
cancel })` is a program source; `new Response(stream, { status, statusText, headers })` reads them. Pipe options,
  `pipeTo`, other transforms, writable sides, start/strategy sources and non-stream Response bodies refuse.
- Web Storage: getItem/setItem/removeItem. `localStorage` lives in the host preference directory; `sessionStorage` in
  process memory (kept across realm recreation, never on disk, no quota) and is absent in worker realms.
- `setDracoBaseUrl` must be generation-known and precede compressed loads; their arguments may
  be the spread tuple of a closed call, which runs at generation. KTX1 selects a
  device-supported BC/ASTC candidate.
  `loadKtx2Texture2D` packages the pinned decoder's compressed mip chain for a known URL; each load selects its
  linear/sRGB format. Unsupported native formats refuse.
  An object URL (`URL.createObjectURL(blob)`) as the URL: `loadTexture2D` decodes the URL's bytes; `loadKtx2Texture2D`
  selects, by the bytes' content, the chain packaged from the same KTX2 image in a file the program fetches as bytes
  (the whole file or a member of a zip archive), and rejects other bytes. A realm settles both as promises.
- `loadGaussianSplatStream` runs the lowered pinned streaming library on the WebGPU-subset device; options are the pin's
  numeric budgets and `signal`. `enableGaussianPointSplatting` and `disableGaussianPointSplatting` use the pinned
  point renderer for streams. `splatsData`/`updateData` admit equal-count replacement.
- MeshLoD (`loadMeshLoD`, instances, scene, setters, diagnostics) runs the lowered pinned library on the WebGPU-subset
  device: packaged `.mlod` sources (or absolute HTTP(S) URLs) read by range, meshopt pages, GPU selection, the pin's PBR
  over `PbrMaterialProps`.
  Options include `request.fetch` (`typeof fetch`). In-memory sources refuse.
- Environments: HDR (pinned GGX prefilter), DDS, `.env`, baked BRDF LUT, static local probes, procedural sky. Live probe
  rebuilding refuses.
- Closed Chromium producers bake canvas pixels/atlases; CSG2 bakes unchanged identity-transform boxes/spheres.
- Node particles: frozen/baked sets, Sprite2D sheets, native pure-2D graphs, emitter providers. Mixed frozen/native sets,
  dynamic emission shapes and post-registration texture/blend changes refuse.

## Engine and frame loop

- One engine per entry setup. Rebinding an engine alias refuses.
- `createSurface` takes a retained canvas, or an element whose tag only run time knows (a Window document's lookup):
  that selects the Window realm, which throws unless the element is a canvas.
- `msaaSamples`: 1 for numeric 1, else 4; other constants refuse.
- Native loops own extent refresh; `resizeEngine` runs the pin's `resizeSurface` on an application realm's DOM canvas.
- An application realm's DOM canvas backing store is sized only by the pin's `resizeSurface` (client box, device
  pixel ratio or a getter the program defines for it on the global object, `maxDevicePixelRatio` option or write) at
  `createEngine`, `resizeEngine` and each frame head, on every
  platform; windows keep native density and composite it scaled. Without a realm the window is the only surface: a
  static cap of 1 or more applies as below (desktop keeps devicePixelRatio 1); any other cap selects a realm.
- A Window realm's global: `Object.defineProperty` getters redefine its host accessor `devicePixelRatio`; a `fetch`
  replacement is erased loading instrumentation. Writing or defining another host property refuses.
- A global-object member only the program's types declare is the Window realm's state where program code may write it
  (outside a branch the generation-time browser state rules out); otherwise no host page installs it and it reads absent.
  A write may reach the global object through it, a value of a type it is declared or given as, or a variable it is
  given to; through an open type (`unknown`, `object`, an index signature) only once such a value is given as one.
  Deletions write nothing.
- Device recovery rebuilds GPU resources from CPU owners; GPU-only storage buffers lose contents. Only the scene
  strategy recovers; a loss with sprite, text, effect or frame-graph contexts refuses with the pin's message.
- Recovery registers before `startEngine` in the entry, anywhere in an application realm.
- `startEngine` inside a block (a catch clause, a branch, the entry promise's rejection handler) selects a realm.
- After `stopEngine` no frame renders: the canvas keeps its last image, which a pending capture reads.
- GPU task timing refuses TAA, screen-space and pass-less copy tasks, and on SDL_GPU colour/post-process tasks in frames
  holding a TAA task.
- Compute: generation-known WGSL, f32/u32/i32 writers (no f16), uniform/storage buffers, textures and samplers. Six-layer
  storage views with cube sampling need Dawn or patched SDL D3D12/Vulkan/Metal.
- Right-handed programs (`babylon-lite-rh`) build the pin's right-handed variant: lowered sources read its folded
  bodies, including each family's pipeline front face.

## Cameras and input

- ArcRotate/Free cameras, orthographic projection, viewports and SDL controls are live; `attachControl` variants keep
  independent attachments.
- ArcRotate limits read back as `setCameraLimits` wrote them, `undefined` until set.
- `shouldHandlePointerDown` takes the press's PointerEvent (mouse or touch), as the DOM path spells one.
- Window realms: keys reach camera controls after a primary press on the canvas gives it focus.
- Parented/geospatial cameras, high-precision matrices and floating origin refuse public matrix caches; later
  orthographic plane writes refuse.

## Platforms

Backends per platform: [backends](backends.md#backend-comparison). Commands: [Android](development.md#android),
[iOS](development.md#ios).

- Android: ARM64/x86_64 APKs, API 28+ (retained UI 29+), landscape immersive fullscreen, Back exits. Multiple native
  windows unsupported. Without a realm, a static `maxDevicePixelRatio` caps the render buffer.
- iOS: 16+, SDL UIKit. Landscape fullscreen at native density or, without a realm, `maxDevicePixelRatio=1`; other
  caps refuse. Device bundles are unsigned and unqualified; no signing or App Store flow.

## Loading

| Format            | Limits                                                                                                                                                                  |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| glTF              | Contiguous FLOAT MAT4 inverse binds; contiguous animation accessors; fixed light capacity; raw bytes self-contained; orthographic cameras and distinct-image ORM refuse |
| `.babylon`        | Parented meshes/nodes, Standard materials, point lights, cameras; no `maxMeshes`                                                                                        |
| Closed collectors | No rest/default parameters, early break, instanced/splat producers                                                                                                      |

`enableGltfCameras` and `enableGltfCpuTangents` must precede loading. `updateTexture2DFromPixels` and
`queue.writeTexture` write `createTexture2DFromPixels` textures; other sources, fractional or out-of-bounds regions, and
texels a sprite atlas copied throw. Other runtime texture uploads are unsupported.

`loadGltf(engine, await response.arrayBuffer())` loads the one packaged file the fetch serves (GLB or `data:` URIs), in
an application realm too; bytes held in a binding refuse. `decodeAudioData` of such a read links that file's decoder
alone.

A function returning `loadGltf(engine, new Blob(...))` over closed data (typed arrays, `JSON.stringify`, `btoa`), its
engine read nowhere else, runs at generation; its call loads the document it built, packaged.

`loadGltf` with a runtime URL, in runtime control flow or repeated out of order profiles its documents: each composes
once and its containers announce their rows by path. A runtime URL skips documents missing a buffer or image.
`loadTexture2D` address modes may be runtime members of a string-literal union. `getOrCreateSampler` keys samplers
as the pool does (no comparison, LOD floor or W mode); a render target texture's `sampler` write binds in shader
materials. A clone of a glTF root held as a `SceneNode` (an async result field) checks at run time that it is an
imported root for `createHierarchyInstancePool`.

`KHR_texture_basisu` images package from external URIs or embedded buffer views. Loaded albedo reads retain
the pinned extension's texture identities; material extensions run as the pin's own features. Separate-image ORM
composition and source albedo reads with `KHR_texture_transform` refuse.

## Meshes and hierarchy

- Data mesh creation and replacement accept numeric buffer views; retained CPU streams preserve their aliases.
- Position, normal, colour, tangent and UV attribute uploads accept runtime mesh loops; they update GPU buffers only.
- Reached builders, data factories, lines, CSG and thin instances with admitted options. `createLines` and
  `createLineSystem` take static or run-time `Vec3` points (colours need static rows) and construct at run time.
- Thin-instance pools with compute tasks or geometry-output tasks refuse. Device recovery fails explicitly when thin-instance GPU buffers remain owned; recovery registration is admitted.
- Mesh `parent` also accepts an `IWorldMatrixProvider` record, polled each frame; `mesh.skeleton`/`morphTargets`
  presence reads loader facts; `container.entities` is a node list (a runtime document checks its sole root).
- Meshes parent to meshes or transform nodes; transform nodes only to transform nodes. Scene writes to imported nodes load
  the pin's glTF node hierarchy; animated/morphed assets, punctual lights and cameras then refuse.
- Transform-node `worldMatrix` retains the pin's local/world buffer identity and lazy subtree invalidation,
  including reads through stored `SceneNode` handles.
- `setMeshOpacity` on Standard and PBR meshes: below 1 the mesh draws in the transparent pass under
  the pin's per-binding alpha policy; at 0 its colour draws skip and its shadows still cast. A crossing of 1 rebuilds
  the render plan; an explicit task keeps the binding it resolved unless `enableRenderTaskMeshRefresh` follows the
  mesh (no override). Node/shader materials below 1 throw the pin's errors; a MeshLoD or other target refuses.
- A mesh removed from its last scene retires ([fidelity](fidelity.md#semantic-contract)); re-adding or cloning it
  refuses.

## Materials

- Light position/direction component assignments and `.set(...)` preserve the selected light.
  `_bumpLightVersion` is a callable property and invalidates shadow refresh gates.
- Clustered point/spot lights and containers can be stored in application records and arrays. Light scalar fields and
  retained position/diffuse/direction tuples are mutable; `markClusteredLightContainerDirty` publishes edits.
  Populate lights and scene meshes before attaching the container; capacity and point/spot layout stay fixed.
- Rectangular area lights (`createRectAreaLight`, `enableRectAreaLights`) with solid emission light PBR and Standard
  receivers; Standard `roughness` feeds the LTC lookup. An unprocessed `emissionTexture`, area shadows, Node lighting
  in an area scene, and a layered PBR BRDF under a reaching area light refuse at run time with the pin's messages.
- Textured area emission: `processAreaLightTexture` over a `loadTexture2D` texture with generation-known source and
  options runs the pin's processing at generation. Each scene draws under its own area lighting (none, solid or
  textured), and its emission snapshot follows image and light changes.
- A light's `parent` may be a mesh, transform node or imported root, a mesh's `parent` may be a light, and
  `light.rotationQuaternion.set` composes with its transform.
- Standard, PBR (clearcoat, sheen, iridescence, anisotropy, transmission), Grid, shader and node materials.
  PBR field writes accept a material narrowed by `isPbrMaterial`; `baseColorTexture` replacement takes a loaded, solid
  or stored file texture before scene registration, or after `startEngine` (and in callbacks), where it binds at the
  next `rebuildMaterial`; so does `normalTexture` on a material created with one.
  Parallax occlusion (`setPbrParallaxOcclusion`, `setStandardParallaxOcclusion`): the pin's validation and uniform
  writer over an RGBA8 loaded or pixels height texture (other sources throw); props and textures set later take effect
  at `rebuildMaterial` (PBR scalars also at `markMaterialUboDirty`). `setStandardBumpTexture` takes any stored texture
  or null.
  Bent normals: `enableBentNormals()` is an unconditional call before scene registration; `bentNormalTexture` writes
  on loaded or created PBR materials precede registration and refuse without it.
  `createPbrMaterial()` accepts omitted options and uses the pinned texture/factor defaults; `baseColorTexture` may
  be a pixels texture. `setPbrAlphaCutoff` takes a static cutoff on a created material before registration and refuses
  on an `alphaBlend` one.
- `rebuildMaterial` of a registered scene rebuilds, at the next frame, every mesh row drawing the material (its views
  unless `rebuildViews: false`); its completion is a promise where a PBR mesh rebuilds. `rebuildFrameGraph` outside
  setup refuses. Other replacement after binding refuses; direct factor-array writes do not bump UBO versions.
- Shader materials: up to 16 vertex/fragment 2D/array sampler pairs, storage buffers, `setShaderUniform` by runtime name.
  Runtime resource replacements refresh shared GPU bindings;
  render-target colour and sampled depth textures rebind per draw. Template text and plugin `getCustomCode`
  functions run at generation with scalar or fresh literal-data arguments; reaching host/engine APIs, `this`, module
  `let`, clock or random refuses. Retained objects stay native. A stage text builder's own `toFixed(n >= 1)` or
  `toExponential` call on a run-time number of a number, tuple or record argument reads a material uniform holding
  the number its text denotes, where WGSL reads an f32 value in a function body or as a module-scope
  `const NAME: f32 = <number>;`; other positions, other reads of such a number and integer spellings refuse. A stage
  that is a function literal's call reads its known formatted numbers from uniforms too when its whole text lifts.
  `attributes` and `samplers` lists may be a local list built by pushes generation settles, or a closed call (a module
  list mapped to names) run at generation. A list may
  spread a call to a local function that only returns an array literal: run-time arguments are read once and its
  entries' run-time defaults read the callee's parameters.
  `depthBias`, `depthBiasSlopeScale` and `depthOnlyFragment` control pipeline depth behaviour. WGSL `@interpolate`
  and static `blend` overrides are supported (`add`; `zero`, `one`, `src-alpha`, `one-minus-src-alpha`, `dst`, `dst-alpha`).
  Conditional option spreads select up to 64 static variants; effectful predicates or conflicts with earlier evaluations refuse.
  Generation-selected nullish uniform, sampler, external-texture, storage-buffer and define declarations use the pinned
  empty defaults, including absent retained fields and getters.
  A typed uniform declaration of a system matrix (`mat4x4<f32>`, no default) is that system uniform.
  `createStandardNoColorMaterialView` may run in a loop of run-time passes.
  Depth-only render tasks use each
  material's pipeline, including custom vertex transforms and `depthOnlyFragment` discards.
  `screenSize` uses the current pass dimensions. Static descriptor arrays may use closed ECMAScript calls and callbacks.
  Reads of `scene.view`, `scene.viewProjection` and `scene.vEyePosition` are supported. Fragment entry points may
  return no value; vertex entry points may return `@builtin(position) vec4<f32>` directly.
  Shader interface structs admit signed/unsigned 32-bit scalar and vector fields, including flat integer varyings.
  Instance inputs follow mesh buffers and `useThinInstanceColors`. Incompatible layouts refuse at generation;
  unknown material selections require a recorded shader/mesh association and validate the compiled lanes before drawing.
  Unused scene-local shader materials retain their IDs and resource slots without compiling stages; task overrides
  participate in mesh-layout discovery and retain their own texture bindings, including runtime replacements.
  `needAlphaBlending` and `depthWrite` read the shader factory's flags; other material families yield `undefined`.
  Alpha-to-coverage on Standard, PBR and shader materials; NodeMaterial refuses. Storage uploads preserve typed-array, DataView and ArrayBufferView byte ranges.
  `setShadowCasterMaterial` binds an alternate shader caster; PCF/CSM creates cached shader no-color views and
  follows caster override chains; shader ESM views are unsupported.
- External video textures come from a closed zero-parameter producer before engine start.
- Node materials: closed NME graphs; scalar inputs writable live; vector writes and topology changes refuse. Geometry MRTs
  need static packed FLOAT attributes.
- Material plugins: explicit enablement and constant priorities; priority mutation and dynamic shader signatures refuse.

## Animation and deformation

- glTF LINEAR/STEP/CUBICSPLINE, TRS, skins, morphs, material/light/visibility pointers, masks, weighted/additive mixing.
- Property tracks: numeric leaves, linear/step; easing callbacks refuse. Autonomous managers cannot share a program with
  a persistent application RAF loop.
- GPU skinning, storage morphs, VAT, thin instances. Direct morphs: one pre-start attachment per mesh.
- `setVatTime` writes the VAT clock lane until the handle's next `play`/`update`.
- `createVatBakeResults` uploads prepared VAT payloads with the pin's checks. Bakes are storable handles; their counts,
  clips and bone captures read natively. `texture` is not lowered.

## Sprites, picking, flow graphs, gizmos

- Sprite2D, billboards, atlases, Y-sort. Mixed transparent draws tied in depth/order or without a camera refuse.
  Capacities Ã¢â€°Â¤ 4,294,967,295; buffers 32-bit sized.
- `addBillboardSystemToScene`, `addDepthHostedSpriteLayerToScene` and `addTextRenderableToScene` add a member
  once per scene; it draws after the next scene build. Collection removal, snapshots and subscriptions are unsupported.
- Picking: `createPickingRay` needs no GPU picker; detailed picks skip thin instances, billboards and splats.
  A `pickAsync` filter is the scene's predicate per mesh; `ignore` skips a mesh or its thin instances. A `discard`
  rule's key, WGSL and storage layout fold at generation (literals, constants, conditional arms, or a model run of
  the call building it with engine values opaque) into the pin's pick shaders; each storage `data` runs per mesh
  and pick, null drawing that mesh unruled; the pick refuses a rule other than the one its key composed. A
  `worldAdjustWgsl`, `vertexData` or vertex-visible storage draws every candidate through the advanced pipeline;
  `vertexData: "uv2"` and a rule over a deforming or VAT mesh refuse. VAT meshes pick through their baked pose; a
  detailed VAT pick refuses. A result's `thinInstanceIndex`, `faceId` and `distance` are the resolved hit's; a stored
  or awaited result's `pickedMesh` becomes a Mesh of the entry's engine after a run-time check that it picked there.
- KHR_interactivity blocks: SceneReadyEvent, OnSelect, Sequence, Get/SetVariable, Get/SetProperty, arithmetic, Abs,
  Floor, LessThan, Clamp, Combine/ExtractVector2. Others refuse.
- Gizmos: display, bounding boxes, rotation editing; no bounding-box/scale drags.

## Physics

Bullet: bodies, shapes, aggregates, masks, triggers, raycasts, floating origin, character control, thin-instance bodies.
Constraints: ball/socket, distance, hinge, prismatic, lock, slider, six-DOF with inline limits. Springs, motors,
inertia orientation, thin physics with floating origin and triangle children in containers refuse.
Heightfields need square ground grids. Contract: [physics](fidelity.md#physics-contract).

## Audio

LabSound/SDL3. A program reaches Web Audio through the Lite audio engine (`createAudioEngineAsync`,
`unlockAudioEngineAsync`, `disposeAudioEngine`): its `audioContext` creates buffer source, gain, oscillator,
biquad filter, panner and stereo panner nodes and buffers (`createBuffer`, `getChannelData`), decodes audio
(`decodeAudioData`), connects and disconnects nodes, schedules `AudioParam` values (`setValueAtTime`, linear and
exponential ramps, `cancelScheduledValues`) and starts and stops sources. A `PannerNode` is equal-power (`"HRTF"`
refuses: no HRTF data is packaged). A buffer source loops its whole buffer only: a `loopStart`/`loopEnd` region
inside it, or a loop started with a duration, throws at `start`. `createSoundSourceAsync` and `disposeSoundSource`
route a node the program built through the engine's master output. `new AudioContext()`, media elements and media
streams refuse. A `<video>` element is a retained element showing its poster ([UI](ui.md#dom-and-events)); nothing
decodes video ([fidelity](fidelity.md#semantic-contract)).

## Shadows and navigation

- PCF spot/directional, ESM directional, CSM. Directional fits use the world bounds of active thin instances; empty or
  fully parked pools contribute no bounds.
- Shadow generators and caster lists can be prepared without scene scheduling; `registerSceneWithShadowSupport`
  activates shadow passes. Registered empty caster lists clear the shadow map.
- `enableCsmStaticCache` (awaited, before registration): static casters render into a cache texture, copied per layer
  into the map before dynamic casters draw; refit gate, per-frame cascade budget and coverage refit
  (`cascadeCoveragePadding`) as pinned.
- Recast/Detour solo and obstacle tile-cache builds, crowds, obstacles. A build whose `maxObstacles` or `tileSize` only
  the run time knows takes both arms behind the pin's dispatch. Tiled builds without obstacles and off-mesh connections in
  tile caches refuse, at run time in such a build.
- Navcat runs as program code: the pin's `navcat*.ts` modules and the vendored navcat/mathcat TypeScript compile
  with the program ([architecture](architecture.md#lowering-invariants)).

## Frame graph and post-process

- Ordered targets and tasks (`addTask`, `addTaskAtStart`, `addMeshToTask`), MRTs, blits, MSAA resolve.
- `RenderTask.enabled` is the task's own execute gate beside `executionEnabled`; a base `Task` is storable data, and a
  task name takes another task. A render task's `rst` held as optional data is absent when unset; other target options
  refuse it.
- A scene-less `FrameGraphContext` refuses in an application realm: the engine holds it by address.
- Overlay scenes (`createOverlayScene`, `createUtilityLayer`) load the supplied `rt`, resolve into the optional `rst`,
  and clear their own depth after their base's frame graph. A render task publishes both targets through `config`;
  the scene's default producer is `scene.defaultRenderTask`. A base on an auxiliary surface and TAA refuse.
- Render targets accept explicit pinned-default `depthCompare` and `depthClearValue`; other values refuse.
  Explicit `depthCompare` overrides ShaderMaterial depth state. `scene.surface` reads require a known primary-surface scene.
- `buildFrameGraphTask(getFrameGraph(scene), task)` records a render or effect render task added to a live scene, which
  refuses to execute until then, an SSAO task (settings and working resolution) or a copy task (its source resolves at
  every execute). The private
  `FrameGraph._tasks` list refuses (its native indices differ), except a `const` view whose `indexOf(task)` position
  is only tested `>= 0` and spliced out at once (`splice(i, 1)`), which removes that registration.
- A render target's private `_width`/`_height`, read through a cast, is the swapchain target's canvas backing store as
  it is when read; another target's refuses when read.
- A render target's `samples` may be decided at run time (1 or 4). An option written `undefined` is that option unset.
- A `RenderTargetTextureResult` is storable data and a parameter type (`<T extends RenderTargetTextureResult>`).
  Engine resources joined by `??` keep the engine each operand names.
- Render and effect render task `dispose()` releases owned targets (not the swapchain's); executing a disposed task refuses.
  Effect task `record`/`dispose` replacements require a synchronous zero-argument arrow calling a preceding
  `const original = task.record.bind(task)` (or `dispose`) on the same receiver; `try/finally` is supported.
  Base `Task` storage checks the effect-task kind at runtime. Recording runs on graph build and canvas resize,
  not on each execute; scene disposal calls the current dispose wrapper. Other method writes refuse.
- TAA: one scene, explicit Standard color tasks, engine-format color, depth24plus-stencil8, single-sample inputs, created
  before its scene registers (after frames ran, too). These hold for frames whose frame graphs hold a TAA task; any
  other frame of a program reaching TAA encodes every task kind as one without it.
- `enableGeometryVelocity(task, { previousDepth })`, unconditional before scene registration: the task's PBR views write
  material-point velocity (previous world, bones and morph weights; previous view depth in Z), and every Standard
  LINEAR_VELOCITY view of the program writes its previous world, bones and morph weights with the same output. A
  transform write that leaves the packed world unchanged moves nothing.
- Without it, a LINEAR_VELOCITY task's preload (at registration, or when a material family first reaches the task)
  loads the previous bones and morph weights for Standard views once its scene lists a skinned or morphed mesh; a
  Standard view of a deformed mesh built before that refuses, as the pin does.
- `enableRenderTaskTransmission` with `linear: false` on a non-swapchain render task: the pass breaks before
  transmissive transparent draws (`copyCount`) to grab colour from `rt`. With `grabDepth`, it snapshots the attached
  depth (`depth ?? rt`, including geometry and overlay depth; null without depth). Multisampled grabs average colour
  and take depth sample 0. Enable depth or multisample grabs before recording; `grab.texture` and `depthTexture` read
  live for `setShaderTexture`. The per-task linear arm refuses. Automatic scene transmission cannot retarget shared colour.
- Contact shadows, one-bounce GI, screen-space ambient occlusion
  (`createScreenSpaceAmbientOcclusionPostProcessTask`), EffectWrapper/EffectRenderer with bounded layouts and an
  add-equation blend state over `zero`, `one`, `src-alpha`, `one-minus-src-alpha`, `dst` and `dst-alpha`; custom
  vertices refuse. A fragment held in an unwritten `const` helper result may select finite variants from boolean
  or string-literal-union inputs when those inputs re-read unchanged at the wrapper; unbounded text refuses.
  Effect textures come from solid/pixel factories or render targets, with 2D float or depth layouts;
  scene frame graphs sample depth through `textureLoad`. Effect samplers use the `filtering` binding type, or
  `comparison` over a `viewDimension: "2d-array"` depth layout, which takes only `getCsmReceiverTexture` and samples
  its comparison sampler in a scene frame graph's effect task.
- `createSsaoTask` (XeGTAO): perspective and orthographic cameras, every quality, view normals from a geometry task or reconstructed from depth, temporal
  reconstruction with a geometry `velocityTexture` (and `velocityHasPreviousDepth`), `resetSsaoTemporal`,
  `enableSsaoHalfResolution`, `enableSsaoMotionPruning`, live `enabled`/`radius`/`intensity`/`historySamples`.
  Live `quality`, `normalTexture` (one attachment, or none), `temporal.enabled` and pruning `enabled` writes, and a
  normal input chosen at run time, compose every mode they select. `enablePbrSsao` feeds diffuse IBL in the task camera's
  PBR color passes; alpha-tested materials keep their discard in non-color passes. A setting written by a computed key needs a string-literal-typed key.
- `setEffectTexture` takes solid, pixel or render-target textures by binding name or number, including cached pixel
  textures and live changes between these kinds. Pixel bindings preserve sampler/sRGB settings, replacement identities
  and live region writes. Render targets bind in frame-graph effect tasks only, through the bound texture's `sampler`.
- Image processing: exposure, contrast, toneMapping, toneMappingEnabled.

## Text

Font parsing/shaping/packing at generation; live layout over the packaged repertoire. `updateTextData`
(reset/addRun/removeRun/replaceRun) and `updateDefaultTextData` are live. Renderable text needs one
text-only default scene with a static FreeCamera or supported ArcRotate. User glyph storages refuse.
