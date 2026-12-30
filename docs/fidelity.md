# Fidelity

Where native behavior deviates from the pinned Babylon Lite browser page. Pinned source is the reference;
anything not listed here must match it.

## Semantic contract

| Boundary | Native behavior |
| --- | --- |
| Workers/Window | AOT factories, typed cloning; ResizeObserver polls every 16 ms |
| Union assertions | `(x as A).f` on a union holding another member throws (JS reads `undefined`); a value that is no instance asserted to a class or brand throws TypeError at the assertion, as does a document value read or stored as a record type holding an engine object that is not such a record, and an absent value an assertion stores in a required engine slot |
| Asserted element reads | An asserted number-array read past the end yields NaN for numeric consumers, truth tests and equality with a known number; other asserted reads throw (JS yields `undefined`) |
| Records | Record types one value is stored as share one layout; copies only where unobservable |
| Class instances as records | A class instance stored as an interface-typed element or field is a view bound to the instance; enumerating the view lists the interface's members |
| [Native storage](architecture.md#compiler-invariants) | A native class field read before its first store is its type's zero (JavaScript reads `undefined`); storing runtime `undefined` into a native number array or field throws, as does a write at an index that is no array index (`xs[1.5] = v`). A hole of a native array of numbers, strings, booleans, BigInts or containers reads as `undefined`, except where the read's type holds none: a number's gives NaN as under Asserted element reads, another refuses at the read. `new Array(n)` fills one with 0, `""`, `false`, `0n` or an empty one, not holes |
| Strings/ICU | UTF-16 over WTF-8; `Intl.NumberFormat` formats through host ICU/CLDR |
| Math | `Math.random` is deterministic |
| Error | `stack` is undefined |
| Weak collections | Object, array, function, and erased record/callback/DOM keys are weak GC ephemerons; other keys are strong. A `WeakRef` holds its target as such a key |
| Retired meshes | Kept while a child, shadow caster array, physics body or gizmo names them; afterwards access throws "Native handle refers to a retired record" |
| Promises outside a realm | `await` reads the settlement in place; a pending one ends the activation without catch/finally; a later settlement throws. Where this order would be observable, the program takes a realm. A library operation's effects show only in its result |
| Erased browser promises | In a realm an `await` of one takes a turn and reads the erased value; one under an erased browser-only guard refuses |
| Uncaught callback errors | Reach the entry handler and exit with status 1 (browsers continue) |
| Files | Atomic replacement; iOS publishes through UIKit/file providers; FileReader loads inside `readAsText` |
| HTTP | WinHTTP/libcurl, system TLS, no cookies/CORS/HTTP cache; WinHTTP pool 6 per server; 8 MiB queued per transfer; 256 MiB bound on fetched bodies and text/json/arrayBuffer (not streams); `statusText` is empty; a packaged response ignores an abort once its read started |
| HTTP request body | 32 MiB |
| HTTP timeout | Windows: 5 s without progress; libcurl: 5 s connect, then under 1 byte/s for 5 s. Realm close and abort cancel transfers; a keepalive one survives realm close (exit waits for it), its body in one 64 KiB quota per process |
| Byte streams | Packaged responses have no headers; Blob and packaged bodies stream as one chunk (Chromium: 64 KiB chunks); compression is canonical zlib level 6, so deflate data can differ from Chromium's zlib (gzip header equal, OS byte per platform) and decompresses identically |
| Packaged URL inference | 256 candidates; uncertain mutations, dynamic queries, traversal and encoded separators refuse |
| Environment | Secure context; `navigator.onLine` refuses, `deviceMemory` is 8, `userAgentData` is `undefined`; one `performance.timeOrigin` per process |
| Compute limits | Dawn queries device limits; SDL_GPU uses 256-byte uniform offsets |
| GPU errors | A device failure throws from the call or frame it is of, then reaches `uncapturederror` listeners; error scopes hold none and resolve null |
| GPU task timing | Dawn times on passes; SDL_GPU at source pass boundaries; omitted passes are untimed |
| GPU frame timing | SDL_GPU writes the frame timestamps outside passes; Dawn in empty marker passes (the pin dispatches one workgroup) |
| Scene registration | `registerScene` settles without the pin's intermediate awaits (builders, preloads, async pipeline preparation) |
| Material rebuilds | A material texture written after registration binds where its draw row next uploads: the first frame, or the next `rebuildMaterial` (the pin binds at registration and rebuild); a rebuilt PBR material's completion is already settled |
| Listener signals | Abort removes only the listener its add created (DOM); Chromium can also remove a same-key re-add until GC |
| Pointer offsets | `offsetX/Y` equal `clientX/Y`: exact only for the full-window primary canvas |
| CSS percentage math | A transition or animation to or from a percentage that min()/max()/clamp() bounds swaps the value at its midpoint; unbounded calc() terms mix |
| Touch | Attached cameras run the pinned touch gestures; a page `wheel` listener receives a two-finger span as wheel zoom while no `touchstart` or `touchmove` listener takes the touches; the primary contact's pointer events drive mouse hooks; a long press ends the tap but fires no contextmenu; the tap slop and long-press time are Chromium desktop's on every platform |
| Video | No decoder: a `<video>` shows its poster and fails every source as unsupported: an `error` event (MEDIA_ERR_SRC_NOT_SUPPORTED), then `play()` rejects with NotSupportedError (`preload="none"` waits for `play()`); no controls are drawn; without a decodable poster the box has no intrinsic size (a browser keeps 300×150) |
| Pointer capture | Window applications: a capture a pointermove listener sets targets from a later motion packet; pointer lock does not make `setPointerCapture` throw |
| Skinning | GPU picking skins the first four of eight influences |
| Forms | Forms never submit (no `submit` event or navigation). No autofill, spell checking or constraint validation (`pattern`); a pressed label's own click is not dispatched, only its control's |
| Video textures | One frame from Chromium's WebGPU import, baked RGBA8, sampled as 2D |
| Thin-instance culling | May use the pin's all-active fallback |
| Splats | Synchronous render-thread sorting |
| Canvas atlases | Pixels come from the producing browser's Canvas2D (host Chromium, or an [Android atlas bundle](development.md#android)) |
| Draw counts | `drawCallCount` includes transport draws |

## Numeric width

- Numbers stay double until source Float32 stores. An integer `for` counter written nowhere else counts in 64 bits.
- Matrix order, layout and rounding are part of the contract; signed-zero byte differences can remain.
- glTF light scalars/colors are float (oversized ranges clamp); spot-angle math stays double until the uniform store.
- Imported cameras keep double fields and Float32 matrices; glTF node rotation, scaling and `matrix` store as float.

## Rendering

- glTF primitives without NORMAL use the pin's generated smooth normals. Mesh blocks carry `mesh.worldMatrix`
  (eye-relative under floating origin); palettes hold 64 matrices.
- SDL single-sample image processing samples texel centers; single-sample transmission uses mip-zero loads.
- Linux Vulkan surfaces and canvas-emulation resolves request storage-capable allocations to match Chromium's MSAA rounding.
- SDL may use depth-only formats instead of depth24plus-stencil8.
- SDL_GPU draws a shader material with a fragment without `discard` while the uniforms and read-only storage its
  discards test rule them all out. Coverage is unchanged.
- Background arms run their pinned factories at generation. RGBD faces and PNG BRDF LUTs decode on the CPU; the
  `rgba16float` store rounds toward zero.
- Draco/meshopt decoding and KTX2 transcoding run at packaging; KTX2 transcodes only to BC/ASTC (an ETC2 browser can
  pick other bytes).
- Native records keep the rotation lane written last, a quaternion at float width, and derive the other form on read.
- Replacing a material wrapper does not retarget an old pointer writer. CPU-only VAT seeks upload nothing.
- Native texture recreation can reset TAA history the browser kept.
- A depth-resolve task's build refusals throw at its first execute, where its record (registration,
  `buildFrameGraphTask`) throws them in the browser.
- Picking throws natively when primitive-index capability is missing.
- Flow-graph selection readback is synchronous and can dispatch one frame earlier than the browser.

## Physics contract

Bullet substitutes for Havok; physics residuals include solver differences.

| Boundary | Native behavior |
| --- | --- |
| Debug geometry | Node Havok WASM bakes shape descriptors at generation |
| Solver | Parallel collision detection and constraint batches; trajectories and contact order differ from Havok |
| Constraints | Source hinge frames; Bullet six-axis rows otherwise; rows between two immovable bodies stay inactive |
| Radial correction | `0.4 * initialSignedViolation - predictedSignedViolation`, scaled for short steps |
| Contacts | Fitted substeps, speculative contacts, rebound, damping, rest stabilization |
| Deep overlap | About 5% recovery per 60 Hz frame, capped at 1 m/s |
| Prestep | TELEPORT keeps zero kinematic velocity; ACTION uses the immediate swept pose |
| Timing | Fixed steps once per rendered frame; callback milliseconds are float |
| Meshes | Static BVH; dynamic GImpact with approximate inertia; heightfields are static triangle BVHs |
| Containers | Bullet convex children; container material writes leave leaf materials unchanged |
| Boxes/hulls | Zero-thickness axes get the ground-plane adaptation; hulls get no Bullet margin |
| Floating origin | Separate worlds; no cross-region collisions |
| Queries | GJK/EPA, convex sweep; cylinder margin `min(0.015, 0.1 * minHalfExtent)`, box margin 0.015 capped by the smallest half-extent |
| Raycast triangles | `triangleIndex` is the source mesh triangle; Havok numbers compressed pieces, merging coplanar neighbours |
| Threads | One controller owns Bullet's scheduler; workers run no callbacks; clang-cl and MSVC share the SIMD solver layout |

## Text contract

Live text uses the pin's lowered `layoutText` and record graph. text-shaper is HarfBuzz
(`text_layout.hpp`). SDL_GPU keeps text uniforms as CPU copies pushed per draw. Both backends use Slug WGSL.
Arbitrary async text builders refuse.

## Audio contract

- LabSound plays without an autoplay gate.
- A slowed `AudioBuffer` above the context rate plays to its end; Chrome stops it early.
- A sound file below the context rate (48 kHz) is resampled by cubic interpolation, not a sinc filter, so its highest
  frequencies differ from the browser's.
