# Audit

Open findings against the [pinned Babylon Lite](upstream/babylon-lite.json). A finding is deleted when its fix and its
proof are merged; planned work that is not a defect lives in [TODO](TODO.md).

- **P1** wrong or silently dropped behaviour, memory unsafety, or a build that fails.
- **P2** a second implementation of something that has an owner, or behaviour restated instead of lowered.
- **P3** dead code, false text, small duplication.

## Features and activation

| Finding | Priority | What is wrong |
| --- | --- | --- |
| FEAT-1 | P1 | Runtime glTF materials with a normal, occlusion or emissive texture have no composed variant, because the composition tests feature names that do not exist |
| FEAT-4 | P1 | `selectVariant` applies to every glTF that has the variant name, not to the selected container |
| FEAT-5 | P2 | The inventory's "checked" rows often compare an expression with itself |
| FEAT-6 | P2 | The tone-mapping rule is restated by feature name, twice |
| FEAT-7 | P2 | The distinct-image ORM refusal re-derives a pinned predicate that generation already runs |
| FEAT-8 | P2 | CMake restates feature unions that TypeScript already owns |
| FEAT-9 | P3 | Twenty-four features select nothing |
| FEAT-10 | P3 | Inventory text is false in places |
| FEAT-11 | P3 | Small leftovers |

## Babylon Lite behaviour restated here

| Finding | Priority | What is wrong |
| --- | --- | --- |
| DERIV-1 | P1 | The dead-blend pass zeroes the alpha that alpha-to-coverage reads |
| LOWA-1 | P1 | Shadows, physics and scene reads give `.babylon` meshes a box the pin does not have |
| LOWB-1 | P1 | `setParent` on a mesh drops the exact affine local matrix (shear lost) |
| LOWB-2 | P1 | Cloning an imported hierarchy leaves its transform nodes under the source names |
| LOWB-4 | P1 | A physics body on a node rotated through `rotation` starts at identity rotation |
| LOWB-5 | P1 | On a mesh, a `rotation` write after a quaternion write is ignored |
| LOWB-6 | P1 | `exportSceneAsGlb` is a 1,337-line hand-written rewrite that silently drops scene content |
| LOWB-7 | P1 | A second glTF loader, hand-written, for runtime bytes |
| LOWB-8 | P1 | An animated imported camera never changes its camera key |
| LOWB-10 | P1 | Environment sizing ignores assigned mesh bounds |
| DERIV-2 | P2 | A shader optimizer of about 9,000 lines with no counterpart in Babylon Lite |
| DERIV-3 | P2 | The ShaderMaterial prelude is rewritten by hand; the pin's builder already runs in generation |
| DERIV-4 | P2 | `<name>.vert.wgsl` / `.frag.wgsl` claim to be the pin's text, are ours, and have no reader |
| DERIV-5 | P2 | A private mini-compiler lowers `_computeStandardMaterialFeatures` |
| DERIV-6 | P2 | `isStandardUvInverted` and the texture-level rule are transcribed C++ |
| DERIV-7 | P2 | The shadow-filter signature is encoded twice, in TypeScript and in C++ |
| DERIV-8 | P2 | Volumetric fog has its own recording device, and it does not check anything |
| DERIV-9 | P2 | The one-face prefilter shader is made by text replacement over pinned WGSL |
| DERIV-10 | P2 | The pinned instance-cull shaders have two readers |
| DERIV-11 | P2 | The Standard texture binding names are a hand-made table |
| LOWA-2 | P2 | Two complete TypeScript-to-C++ compilers lower pinned code |
| LOWA-3 | P2 | `composeMat4IntoBuffer` is lowered three times |
| LOWA-4 | P2 | Every prepared glTF product has a second implementation in `load_gltf` |
| LOWA-5 | P2 | The record lowerer looks for `co_await` in the C++ it wrote |
| LOWA-9 | P2 | The `.babylon` loader keeps its own mesh upload |
| LOWA-10 | P2 | Morph weights are spread by hand in several places |
| LOWB-11 | P2 | Two scene-node accessors skip the handle generation check |
| LOWB-12 | P2 | `scene-lowerer.ts` restates the pinned scene modules behind shape assertions |
| LOWB-13 | P2 | `physics-lowerer.ts` asserts `havok.ts` and then writes it again |
| LOWB-14 | P2 | Thin-instance physics copies its pinned bodies as text, then writes them by hand |
| LOWB-15 | P2 | CSM static cache: coverage test and frame are hand-written |
| LOWB-16 | P2 | VAT bake and upload are templates behind inventories |
| LOWB-17 | P2 | Line system: three pinned functions restated |
| LOWB-18 | P2 | The sprite handle machine is hand-written twice |
| LOWB-19 | P2 | `registerNodeParticleSet2D` is written three times |
| LOWB-20 | P2 | Property animation creation and weight fades are hand-written |
| LOWB-21 | P2 | Skeleton shadow bounds: pinned bodies as text plus a hand-written copy |
| LOWB-22 | P2 | Small pinned formulas asserted, then typed again |
| LOWB-23 | P2 | The little-endian reader is emitted four times |
| DERIV-12 | P3 | `LightEntry` is the one mirrored block whose layout is typed by hand |
| DERIV-13 | P3 | Pinned numbers retyped in lowering tables |
| DERIV-14 | P3 | Defaults of pinned factories typed in `engine-operations.ts` |
| DERIV-15 | P3 | Three tables of WebGPU blend factors |
| DERIV-16 | P3 | `rebuildSingle`'s light mode is restated beside the assertion that guards it |
| DERIV-17 | P3 | 1,033 lines project the full PBR vertex stage for two opt-in debug shaders that read only `uv` |
| DERIV-18 | P3 | `demotableUniformBlocks` is a list of 21 pinned block names |
| DERIV-19 | P3 | Exports that only tests call |
| DERIV-20 | P3 | Comments and emitted header text that describe a finished migration |
| DERIV-21 | P3 | Regexes over emitted C++ |
| LOWA-6 | P3 | The partial evaluator ignores default values |
| LOWA-7 | P3 | Record comparisons differ from JavaScript, without refusing |
| LOWA-8 | P3 | A store into an `Int32Array` element has no ToInt32 in the numeric lowerer |
| LOWA-11 | P3 | Dead and unreachable code |
| LOWA-12 | P3 | Repeated bodies in the factories |
| LOWA-13 | P3 | Vector helpers have several owners |
| LOWA-14 | P3 | Hand-written C++ where lowering would do |
| LOWA-15 | P3 | Two native families of array algorithms |
| LOWA-16 | P3 | Text replacement over emitted C++ |
| LOWA-17 | P3 | False or orphan text |
| LOWB-3 | P3 | `PbrUniforms`, `build_pbr_uniforms` and `camera_basis` are a retired shader's block, still emitted |
| LOWB-9 | P3 | The version of a mesh parented to a camera is a made-up sum |
| LOWB-24 | P3 | Fixed C++ kept in TypeScript strings |
| LOWB-25 | P3 | Whole pinned bodies copied as contract text |
| LOWB-26 | P3 | Duplicated reader helpers between lowerers |
| LOWB-27 | P3 | Whitespace-normalized text comparison of pinned bodies |
| LOWB-28 | P3 | `mat4_invert_array` is never called |
| LOWB-29 | P3 | Three core lowerers have no caller outside tests |

## Compiler

| Finding | Priority | What is wrong |
| --- | --- | --- |
| IR-1 | P1 | A defaulted parameter given a property of a parsed JSON document never takes its default |
| IR-2 | P1 | A defaulted parameter whose argument is a variant holding `undefined` never takes its default |
| IR-3 | P1 | Generation folds `f(undefined)` without the parameter's default |
| IR-4 | P1 | A generation-known call folds into an engine option and its side effects are dropped |
| IR-5 | P1 | An async function whose text contains `co_await` in a string is not a coroutine (TR-5 is still open) |
| IR-6 | P1 | `closedGenerationValue` is a second evaluator that ignores mutation: shader text is composed from stale values |
| IR-7 | P1 | WeakMap recipe specialization misses a `set` in a loop, `try` or `switch` and selects another material's shader |
| IR-8 | P1 | A store past the end of a native array fills the gap with zeros or empty strings |
| IR-9 | P1 | Volumetric fog has its own evaluator, which skips `if` and reassignment: wrong density shader |
| IR-10 | P1 | `innerHTML` of a run-time string shows the markup as text |
| IR-19 | P1 | A `var` read before its assignment answers zero instead of `undefined` |
| IR-20 | P1 | A method copied to another object runs without its receiver |
| IR-21 | P1 | Writing an inherited static through a subclass writes the base |
| IR-22 | P1 | `break` out of `for await` does not run the generator's `finally` |
| IR-23 | P1 | A write to `arguments` is dropped |
| COMP-1 | P1 | `mesh.material` null tests fold to a constant and `mesh.material?.x` dereferences an empty handle |
| COMP-7 | P1 | A second hand-written property table answers the dynamic reads and writes, and differs from the static one |
| COMP-8 | P1 | Typed engine reads that answer a made-up value instead of refusing |
| IR-11 | P2 | One construct, many sites |
| IR-12 | P2 | Copied helpers and predicates |
| IR-13 | P2 | Emission recovers its own structure by scanning the C++ it wrote |
| IR-14 | P2 | A user helper is recognized by the shape of the Tetris demo's source |
| IR-15 | P2 | Four functions hold 17,700 lines; seams for the largest files |
| IR-16 | P2 | `document.title` can be written and `+=`-ed but not read |
| COMP-2 | P2 | `ProgramObservations` walks the whole program for 26 indices; two are read |
| COMP-3 | P2 | The property table keeps the previous emitter's vocabulary: 15 row fields nobody reads |
| COMP-4 | P2 | Two type descriptors: `DataType` declares 93 kinds, 16 are ever built |
| COMP-5 | P2 | `Value`, `ValueKind` and `ValueFields` are the previous compiler's value model, kept for a dozen scalar facts |
| COMP-9 | P2 | `string-domain.ts` is 1,116 lines for one question that needs two of its fields |
| COMP-10 | P2 | Tests exercise lowerings and analyses the product never runs |
| COMP-11 | P2 | Duplicated small owners |
| IR-17 | P3 | Members nothing reads |
| IR-18 | P3 | Comments naming a plan that no longer exists |
| COMP-6 | P3 | `LoweringServices` still describes the removed lowering context |
| COMP-12 | P3 | Fields and methods without a reader |
| COMP-13 | P3 | Parameters no caller passes |
| COMP-14 | P3 | Fixture programs no test opens, still counted as API evidence |
| COMP-15 | P3 | Orphan example, stale macros and needless exports |
| COMP-17 | P3 | Legacy `Value` built only to be taken apart |

## Native platform layers

| Finding | Priority | What is wrong |
| --- | --- | --- |
| GPU-1 | P1 | Volumetric fog reuses a stale integrated volume: shadow, clustered-light, cookie and self-shadow changes never invalidate it |
| GPU-3 | P1 | `LightCookie.parent` is dropped silently |
| GPU-6 | P1 | Under floating origin, a parented point or spot light is placed at its local position |
| GPU-12 | P1 | Light cookies are kept per device, not per scene: a second scene replaces the first one's cookies |
| GPU-13 | P1 | Dawn: geometry tasks share one scene block, so the last one written wins |
| GPU-14 | P1 | Dawn: the tent-mipmap pipeline and the SSR composite buffer are shared where they must not be |
| PAL-1 | P1 | The `json` dependency is not selected for `export:gltf` and `loader:gltf-runtime` |
| PAL-2 | P1 | `attachGeospatialControls` is accepted and does nothing |
| PAL-3 | P1 | localStorage keys and IndexedDB names that differ only in case share one file |
| PAL-4 | P1 | Concurrent transfers share one libcurl connection cache, which libcurl does not support |
| PAL-5 | P1 | Changing `loop`, `loopStart` or `loopEnd` on a playing buffer source has no effect |
| GPU-2 | P2 | 1,261 lines of Babylon Lite's volumetric fog are transcribed by hand, and have already diverged |
| GPU-4 | P2 | Light cookies, SSR blocks and the thin-instance cull are transcribed by hand in the PAL |
| GPU-5 | P2 | The scene uniform block has two implementations: one generated, one by hand |
| GPU-7 | P2 | The UI overlay repaint planner is backend-neutral but lives in the SDL_GPU file, so Dawn repaints everything |
| GPU-8 | P2 | The binding plan of the volumetric-fog passes is written twice |
| GPU-9 | P2 | A disposed volumetric fog keeps its GPU memory until the renderer stops |
| GPU-15 | P2 | SDL_GPU writes each SSR allocation and pipeline twice: once to prewarm, once to record |
| GPU-16 | P2 | Three SDL_GPU material pipeline builders repeat the same body |
| GPU-17 | P2 | Frame-graph policy is repeated in both drivers |
| PAL-6 | P2 | Touch handling for cameras is hand-written and differs from the pinned handlers |
| PAL-7 | P2 | Four pinned navigation queries are written by hand beside lowered ones |
| PAL-8 | P2 | The feature-to-dependency mapping is stated in four places |
| PAL-9 | P2 | Errors a browser names are thrown as plain `Error` |
| PAL-10 | P2 | A physics body that was once ANIMATED never sleeps again |
| PAL-11 | P2 | Decoded audio is resampled by a hand-written cubic interpolator |
| GPU-10 | P3 | Dead code in the shared GPU files |
| GPU-18 | P3 | The depth-copy shader is written by hand twice, outside the shader pipeline |
| GPU-19 | P3 | Dawn: a failed UI buffer growth leaves a released handle |
| PAL-12 | P3 | The un-owned camera control path is unreachable |
| PAL-13 | P3 | SDL's D3D12 patches rewrite each other |
| PAL-14 | P3 | Confirmed duplicate blocks |
| PAL-15 | P3 | Environment variables are read around the shared helper |
| PAL-16 | P3 | Two patches of the trimmed SDL sit in the vcpkg port directory |
| PAL-17 | P3 | The upstream state of three RmlUi patches is incomplete |
| PAL-18 | P3 | The same Dawn options are listed in three scripts |
| PAL-19 | P3 | The UI default font families are a chain of platform branches |
| PAL-20 | P3 | Small leftovers |

## Runtime and generated C++

| Finding | Priority | What is wrong |
| --- | --- | --- |
| MEM-1 | P1 | A method that replaces the field or global holding its receiver destroys or swaps its own `this` |
| MEM-2 | P1 | `typedArray.sort(compare)` reads out of bounds with an inconsistent comparator |
| MEM-3 | P1 | `Symbol()` is compiled to a string |
| MEM-4 | P1 | `requestIdleCallback` gives a constant deadline and ignores its timeout |
| MEM-5 | P1 | `map.get(event.target)` misses an entry keyed by the same element |
| MEM-6 | P1 | Material and frame-task records are never recycled |
| MEM-7 | P2 | `held_environments()` keeps every loaded environment for the life of the process |
| MEM-8 | P2 | Properties set on a function are never freed |
| MEM-9 | P2 | `array.map` drops elements when its callback shortens the array |
| MEM-10 | P2 | Hand-built library objects answer silently wrong |
| MEM-11 | P2 | A realm value made while the realm is being cleared survives into the next realm |
| MEM-12 | P3 | 219 unused definitions, about 1,600 lines, in the runtime headers |
| MEM-13 | P3 | Every object literal emits a shape accessor, nearly all unused |
| MEM-14 | P3 | Unreached class methods are emitted |
| MEM-15 | P3 | Redundant code in generated expressions |
| MEM-16 | P3 | Event methods called from a camera predicate have no dispatch guard |
| MEM-17 | P3 | Shipping builds pass the folding option the speed build forbids |

## Tooling

| Finding | Priority | What is wrong |
| --- | --- | --- |
| TOOL-1 | P2 | sceneUsesNativeFeature matches a feature by substring of features.cmake |
| TOOL-2 | P2 | clean --orphans deletes the documented macOS shipping trees |
| TOOL-14 | P2 | npm run corpus:verify fails on main (exit 1) |
| TOOL-3 | P3 | --help is not uniform |
| TOOL-4 | P3 | npm test:scenes is sweep spelled twice |
| TOOL-5 | P3 | ARTIFACT_ROOTS names dropped tools |
| TOOL-6 | P3 | two tools size an external program |
| TOOL-7 | P3 | scene-command.ts holds five concerns in 3868 lines |
| TOOL-8 | P3 | tests named after an audit |
| TOOL-9 | P3 | runtime switches read but undocumented |
| TOOL-10 | P3 | validate cannot select a compiler or shader target, process can |
| TOOL-11 | P3 | docs/backends.md code layout is stale |
| TOOL-12 | P3 | docs/architecture.md restates file lists of src/ir that drift |
| TOOL-13 | P3 | audit.md is a log of done work |

## Documentation

| Finding | Priority | What is wrong |
| --- | --- | --- |
| DOC | P2 | [features](docs/features.md), [ui](docs/ui.md) and [fidelity](docs/fidelity.md) hold 25 false, 15 missing, 8 duplicate and 23 verbose statements |
