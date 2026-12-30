# Development

## Setup

Requires Node.js 22.13+, CMake 3.24+, Ninja, C++20, vcpkg, PowerShell, a GPU and WebGPU-capable Chromium.
Windows: clang-cl for development and tests; MSVC only for release builds. Linux/macOS: Clang.

These are build prerequisites. Runtime platform limits live in [features](features.md#platforms), GPU requirements in
[backends](backends.md), and outstanding runtime qualification in [TODO](../TODO.md#qualification).

```powershell
npm ci
npm run dev:setup
npm run doctor
npm run scene -- process scene1
npm run scene -- parity scene1
```

- `scene` finds CMake through vswhere. Dependency scripts and Android need PATH, `CMAKE_COMMAND` or `-CMake` (Visual
  Studio bundled CMake example: `$env:CMAKE_COMMAND = 'C:/Program Files/Microsoft Visual Studio/<version>/<edition>/Common7/IDE/CommonExtensions/Microsoft/CMake/CMake/bin/cmake.exe'`).
- Patches: [native/patches/manifest.json](../native/patches/manifest.json) lists each patch series, its builds, purpose and
  upstream state. `native/patch-identity.cmake` selects build series; `npm run patches:check` verifies the inventory and its consumers.
- Built Dawn, LabSound, RmlUi and trimmed-SDL artifacts record source, patches and variants: configure refuses a mismatch,
  warns on an unrecorded artifact; `dev:setup` rebuilds stale ones. LabSound test fixtures also refuse an unrecorded one.

### Linux prerequisites

Install [PowerShell 7](https://learn.microsoft.com/powershell/scripting/install/install-ubuntu), Node.js and Chromium.
Package-install example for Ubuntu 24.04 (not a minimum supported Ubuntu version):

```sh
sudo apt-get install build-essential clang cmake ninja-build git curl zip unzip \
  pkg-config python3-venv autoconf autoconf-archive automake libtool ccache \
  libltdl-dev libx11-dev libx11-xcb-dev libxft-dev libxext-dev libxrandr-dev libxinerama-dev \
  libxcursor-dev libxi-dev libxfixes-dev libxss-dev libxtst-dev \
  libwayland-dev wayland-protocols libxkbcommon-dev libegl1-mesa-dev \
  libibus-1.0-dev libdbus-1-dev libfontconfig1-dev libvulkan-dev mesa-vulkan-drivers \
  fonts-noto-core fonts-noto-color-emoji

git clone https://github.com/microsoft/vcpkg.git "$HOME/vcpkg"
"$HOME/vcpkg/bootstrap-vcpkg.sh" -disableMetrics
export VCPKG_ROOT="$HOME/vcpkg"
export CMAKE_GENERATOR=Ninja
export CMAKE_BUILD_PARALLEL_LEVEL=3
export VCPKG_MAX_CONCURRENCY=3
```

Needs a graphical session with GPU access; `SDL_VIDEODRIVER=x11|wayland` selects the display. Set `CHROME_PATH`,
`CC`/`CXX` as needed; compiler changes need fresh dependency workspaces.

### macOS prerequisites

Command Line Tools, Clang 18+, CMake, Ninja, Node.js, PowerShell, Git, pkg-config, vcpkg; same exports as Linux plus
`CC`/`CXX` pointing at LLVM. Set `MACOSX_DEPLOYMENT_TARGET` before building dependencies (ARM needs 11+).
LLVM libc++ must keep Apple availability annotations: remove
`_LIBCPP_HAS_NO_VENDOR_AVAILABILITY_ANNOTATIONS` from `include/c++/v1/__config_site` if defined. Apple Silicon runtime
validation needs an Apple Silicon host.

`DEVELOPER_DIR` selects Xcode without changing the global developer directory. Desktop scene and dependency builds use
`SDKROOT` (an absolute SDK directory or SDK name resolved by `xcrun`), or `xcrun --sdk macosx --show-sdk-path` when unset,
for both `CMAKE_OSX_SYSROOT` and `CMAKE_SYSROOT`. Invalid SDK selections fail; iOS builds select their requested SDK independently.
Use fresh dependency and native build directories after changing the compiler, SDK or deployment target.

### Android

Java 17, SDK platform/build-tools 35, NDK 28.2.13676358, writable `ANDROID_HOME`, the Windows CMake path above.

```powershell
sdkmanager --sdk_root=$env:ANDROID_HOME "platform-tools" "platforms;android-35" "build-tools;35.0.0" "ndk;28.2.13676358"
npm run android -- -Scene torus-states -Sdk C:/Dev/android-sdk -Device <serial> -Install
npm run android -- -Scene torus-states -Backend DAWN -Sdk C:/Dev/android-sdk -Device <serial> -Smoke
npm run android:sweep -- --sdk C:/Dev/android-sdk --device emulator-5554 --capture-only
npm run package:demo -- --platform android --scene torus-states --backend dawn --sdk C:/Dev/android-sdk --device <serial>
npm run demos:release -- --platform android --scene torus-states --backend dawn --sdk C:/Dev/android-sdk --device <serial>
sdkmanager --sdk_root=$env:ANDROID_HOME "emulator" "system-images;android-35;google_apis;x86_64"
avdmanager create avd -n bblite-api35 -k "system-images;android-35;google_apis;x86_64"
emulator -avd bblite-api35 -gpu host -no-snapshot
```

- ABI: arm64-v8a default, x86_64 for `android:sweep`; `-Abi`/`--abi` overrides.
- Backend: SDL_GPU default; `-Backend DAWN|BOTH`; sweeps/releases take `--backend sdl_gpu|dawn`.
- `-Install` launches; `-Smoke` needs exit 0 and a PNG. Output: `artifacts/android/<scene>/<abi>`; dependencies in
  `artifacts/tools/<library>-android-<abi>`, reused by fingerprint; `-DawnDirectory` selects a static Dawn.
- Sweep: builds four APKs concurrently (`--parallel`, `--jobs`), captures serially; `--scene` repeatable; `--render-state`
  checks every renderer frame; evidence in `artifacts/android/sweep/<run-id>`. `--capture-only` skips desktop goldens.
  Run standalone builds outside an active sweep.
- Release packaging publishes a ZIP/receipt under `artifacts/releases` (replaced ones move to `.replaced/`).
- Device-matched Canvas2D atlases: run `node tools/bake-android-sprite-atlas.mjs --adb <adb> --device <serial> --socket
<socket> --browser-package org.chromium.chrome --output artifacts/device-atlases.json --module <file#export>`
  (`--module` repeatable) against a running Chromium debug socket, then set `BBLITE_SPRITE_ATLAS_BUNDLE` to the file.
  Unset it to bake on the host. Recreate bundles after source changes; outputs are never overwritten.
- Visual qualification: [same-device comparisons](debugging.md#same-device-comparisons).

### iOS

macOS, full Xcode, Clang 18+; [toolchain selection](#macos-prerequisites).

```sh
npm run ios -- -Scene scene2 -Device <simulator-udid> -Smoke
npm run ios -- -Scene scene1 -Device <simulator-udid> -Install
```

- Default: `iphonesimulator`, host architecture, Dawn/Metal. `-Sdk iphoneos -Architecture arm64` builds a device bundle;
  SDL_GPU needs SDK 16.4+. `-MinSize` selects [trimmed publishing](#minimal-size-shipping-builds).
- Android and iOS: `-SkipGenerate -UseInstalledDependencies` reuses generated inputs, not binaries;
  `-SweepGeneratedDirectoriesFile` selects the dependency union.
- `BBLITE_IOS_TEST_DEVICE=<udid>` enables the system-emoji fixture on a booted Simulator.

## Core workflow

Commands follow `npm run scene --`. Targets are registry IDs, local TypeScript or HTML paths, or `all`.

| Command                                                        | Result                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `help [command]`, `list [--json]`, `show <scene>`              | Usage and registry data                                                                                                                                                                                                                                    |
| `show <scene> --activation\|--adaptations\|--provenance`       | Feature/evidence inventory                                                                                                                                                                                                                                 |
| `status <scene> [--run]`                                       | Generation, payload and executable stamps                                                                                                                                                                                                                  |
| `compile <scene\|all>`                                         | C++, WGSL, assets, manifests                                                                                                                                                                                                                               |
| `build <scene\|all>`                                           | Native build/deployment; no shader compilation                                                                                                                                                                                                             |
| `process <scene\|all> [--cold]`                                | Generate, compile shaders, build; `--cold` redoes work without deleting caches                                                                                                                                                                             |
| `parity <scene\|all> [--backend sdl_gpu\|dawn]`                | Measure against the reference ([ladder](debugging.md#the-ladder))                                                                                                                                                                                          |
| `check <id> [--observe]`                                       | Interaction check / its browser observation                                                                                                                                                                                                                |
| `validate <scene\|all> [--cold]`                               | Process, parity, status checks; `npm run sweep` = `validate all`                                                                                                                                                                                           |
| `syntax <scene\|generated\|all>`                               | Compile the generated C++ of a scene, a generated directory or every scene with the build's compiler, flags and precompiled header, `BBLITE_PARALLEL_SCENES` units at once; nothing is generated, linked or run                                            |
| `survey <entry\|scene\|all> [--previous <inventory.json>]`     | [API readiness and compiler refusals](#sizing-a-capability-before-implementing-it)                                                                                                                                                                         |
| `clean --report\|--orphans\|--all\|--pch\|--dlls\|--artifacts` | Clean outputs; `--orphans` removes unowned builds, stray `dist-*` directories, and superseded `artifacts/vcpkg-installed/*` installs; orphan/all/artifact prune cache inputs unused for `--cache-days` (30); `process <id> --cold` recreates pruned inputs |

- Build dist once with `npm run build`, then `node dist/src/scene-command.js` is faster. Rebuilds refuse while a
  consumer runs; `BBLITE_FORCE_CLEAN=1` skips that check when its lock is stale.
- After restoring source files with preserved size/timestamps, use `npm run build -- --force`; it bypasses the
  metadata reuse check, not the consumer lock.
- Finish generation before native builds and shared-header edits before concurrent builds. Logs go in `artifacts/`.
- For an ad-hoc TypeScript or HTML entry, add `--incremental` to `bblitec` to reuse generation with unchanged arguments,
  compiler, manifest inputs, public directory file lists and generated outputs. Manifest inputs include local model
  buffers and textures. Source edits rerun TypeScript analysis. When the resulting manifest, inline payloads and
  packaging inputs match, the compiler can reuse assets and engine output. Native edits refresh the build stamp.
  Omit the flag or set `BBLITE_COLD_BUILD=1` to regenerate. For native-only edits, `scene -- build` skips generation.
- Ad-hoc sources use folders by stem and diagnostic-only comparisons. `bblitec` URL/page flags: `--public-dir <dir>`
  maps deployment-relative assets (registry scenes use pinned `lab/public`), `--mirror-public-dir` mirrors matching
  loader assets from `--public-dir` when an application computes dynamic asset paths at runtime, `--public-url <url>`
  serves unmapped root-relative ones, `--site-url <url>` sets the base (default `http://localhost/`), `--site-root <dir>` and
  `--site-public-dir <dir>` (falling back to `--public-dir`, then `--site-root`, default page directory) serve `/` for
  HTML host pages as Vite does, and `--condition <name>` selects bundler conditions.

## Integrating a curated parity scene

### Sizing a capability before implementing it

`npm run scene -- survey <entry>` writes to `artifacts/survey/<directory>-<stem>/`:

- `api/report.html`: the pinned declarations the entry references and their readiness.
- `inventory.json`: what the compiler refuses. The entry runs through every stage, emission included, with refusals
  collected (`compileIrSource(..., "collect")`, which never yields output from a program it refused). Each refusal skips
  the smallest unit holding it (statement, function body or declaration) and the stages go on. The file holds every
  refusal, its unit and cascade cause, per-module lines, and `measured.runs[].output`, a digest of a compiled entry's C++
  files and manifest.
- `inventory.md`: refusal classes ranked by weight (the lines of their skipped units, each line counted once, a
  cascade's for its cause), grouped as engine/platform when the engine stage, reach or spelling refused, browser/DOM when
  the document's spelling did (`IrRefusal.origin`), else as language, engine/platform or browser/DOM by the declaration
  of the site's outermost library name.

`survey all` inventories every registered scene and ranks the classes by the scenes they block; `--previous
<inventory.json>` adds the change since an earlier inventory. Group by shared capability and probe source shapes before
implementing.

### Required files

| File                                            | Data                                                        |
| ----------------------------------------------- | ----------------------------------------------------------- |
| `src/scene-registry.ts`                         | Source, title, pose, gates, attribution                     |
| `upstream/babylon-lite-corpus.json`             | Origins/digests                                             |
| `reference/<id>/babylon-lite-golden.png`        | Pinned-browser reference                                    |
| `reference/exact-corpus-manifest.json`          | Source/module/image/query provenance                        |
| `docs/status.md`, `docs/images/scenes/<id>.png` | Measurement and preview (`tools/create-status-preview.mjs`) |
| `checks/<id>.json`                              | Interaction checks; plugins in `checks/plugins/`            |

New scenes need full/foreground MAD below 0.5 on both backends plus interaction checks, and updated registry/corpus
membership tests. Fixture generators: `tools/fixtures/`. ICU changes: `tools/generate-emoji-presentation.mjs`.

## Linting and formatting

```powershell
npm run lint:ts
npm run lint:tools
npm run patches:check
npm run format
npm run format:check
npm run lint -- scene1
npm run lint:cpp -- demos --generated --backend both
```

- `lint:ts` (`-- --fix` for safe fixes): type-aware ESLint. `lint:tools`: strict `checkJs` over tools and plugins
  (`tsconfig.tools.json`) and browser init scripts (`tsconfig.browser.json`). `lint:exports` is advisory.
  Functions invoked by generated child scripts declare `@dynamicEntryPoint` for that inventory.
- Native: LLVM 22 clang-tidy/clang-format (PATH or Visual Studio; `CLANG_TIDY`, `CLANG_FORMAT` override).
- `lint:cpp` takes scene IDs, Ninja build dirs, `demos` (the registered application demos) or `all`; `--backend`,
  `--file`, `--jobs`, `--generated`, `--no-cache`. Validation lints `demos`; `all` is a manual, separate full pass. It
  never builds: build the scenes first, on both backends. A PCH older than its inputs is refused. Results:
  `artifacts/code-quality/`; clean units are cached in `artifacts/code-quality-cache/` (30 days).
- Corpus, references, pins, vendored and generated code are excluded from formatting; fixes are never applied to generated files.

## Validation

Run focused checks per unit. Run the full set only for final validation of a compiler PR or on request:

| Test command            | Scope                                                                                           |
| ----------------------- | ----------------------------------------------------------------------------------------------- |
| `npm test`              | Every test file, including native and shader tests                                              |
| `npm run test:fast`     | Tests whose local test helpers do not launch subprocesses; includes compiler assertions         |
| `npm run test:native`   | Tests with subprocess/native helpers, excluding the shader integration suite                    |
| `npm run test:shaders`  | Refresh all registered scene outputs, then run tool-backed shader integration tests             |
| `npm run test:upstream` | API snapshot check (`api check`) plus 10 corpus, pinned-condition/loader, and IR compiler tests |

Focused suites accept `-- --list`, `-- --test-concurrency N`, and `-- --test-name-pattern pattern`.
Their test-file sets partition `npm test`; fast/native selection follows imports through local test helpers.
Raw PBR validation reads registered scenes' variant manifests. Successful checks are shared by shader bytes, format,
Tint executable and provenance in `artifacts/shader-cache/raw-validation` (30 days); `BBLITE_SHADER_TEST_CACHE=0`
bypasses reuse. `npm test` uses available generated outputs; `test:shaders` refreshes the complete corpus first.

```powershell
npm run lint:ts
npm run lint:tools
npm run format:check
npm run simplify:verify
npm test
npm run sweep
npm run lint:cpp -- demos --generated --backend both
node dist/src/scene-command.js neutrality <saved-baseline-directory>
```

- `npm run sweep`: about 20 minutes warm, hours cold. A new worktree starts cold. Interaction checks are separate
  (`scene check <id>`).
- A change of `src/ir` or `src/lowering` also needs a whole generation of CottageCore, the largest application compiled
  here, from its own checkout: exit code 0, no `undecided` row in the storage report.

  ```powershell
  $env:NODE_OPTIONS = "--max-old-space-size=32768"; $env:BBLITE_STORAGE_REPORT = "artifacts/cottagecore-storage.txt"
  node dist/src/cli.js <CottageCore>/index.html --site-root <CottageCore> --public-dir <built site> --mirror-public-dir `
      --out generated/cottagecore --width 1280 --height 720
  ```

  Then `scene -- syntax generated/cottagecore`. Compare its C++ with a generation of the same sources by `main`, and
  explain each construct that grows. A copy, a test or a lambda added at hundreds of sites costs frames that no image
  shows:

  ```powershell
  node dist/src/scene-command.js emission generated/cottagecore --previous <main's generated/cottagecore>
  ```

- Simplify covers the full diff. Write the record (`npm run simplify:record`, content-hashed in `artifacts/reviews/`)
  after applying findings; source changes invalidate it.
- `npm run status:verify` checks published values, registry names and canvas-only pairs against saved reports.
  Repeatability exceptions live in the neutrality allowlist; scenes with partitioned live text are unchecked.
- Documentation-only changes: link and metadata checks. Rendering checks when executable inputs or measurement contracts change.

## Neutrality

- Neutrality is unchanged rendering: after `npm run sweep`, `neutrality <saved-baseline-directory>` compares each
  scene's differential report cell by cell against the saved one. It is the only neutrality a change must prove.
- Generated C++ changes with every new construction; identical generated output is never required.
- Ocean needs saved native PNGs at 1280×720; live text regions (GPU timing, frame counter) are reported separately.

## Native builds

- `build`, `process` and `validate` take `--backend sdl_gpu|dawn|both` (default both; `BBLITE_BACKEND`) and
  `--compiler auto|clangcl|msvc` (`BBLITE_DEV_COMPILER`),
  `BBLITE_CMAKE_GENERATOR`.
- CMake presets live in [`native/CMakePresets.json`](../native/CMakePresets.json): `dev`/`dev-sdl`/`dev-dawn`,
  minimal-size `min-sdl`/`min-sdl-audio-gamepad`/`min-dawn`, and sanitizer presets `dev-asan-win`,
  `dev-asan-ubsan-posix`, and `dev-tsan-posix` (memory diagnosis: [debugging](debugging.md#memory)).
- Build dirs: `native/build-<id>-release`, suffixed `-sdl_gpu`/`-dawn` for one backend. `parity`/`check` measure every
  compiled backend unless `--backend` (or an ambient `BBLITE_GPU_BACKEND`) selects one. Single-backend measurements
  default to the first compiled backend (SDL_GPU in a dual build). One backend is measured in its own build when that
  is current with the generated tree, else in the dual build; both are measured in the dual build.
- Generation writes `generated/<id>/features.cmake`; `native/dependency-features.cmake` maps features to vcpkg features
  and units. vcpkg SDL is used unless a trimmed SDL (`BBLITE_SDL_DIR`) replaces it.
- Macros: each feature macro has its own `bblite/features/<name>.hpp` (`src/feature-macros.ts`), included wherever
  tested; composition decisions go to `render_capabilities.hpp`. Guards are plain `#if X`; undefined names are errors
  (`-Wundef`, MSVC `/we4668`). Sources are UTF-8 (MSVC needs `/utf-8`).
- Native fixtures (`test/native-fixture.ts`) take `bblite_core`'s standard and options from `native/CMakeLists.txt` and
  refuse fixtures that restate them. A test names every `.cpp` of `test/fixtures` (`test/test-suites.test.ts`).
  Successful builds are cached in `artifacts/native-fixture-cache/` (30 days);
  `BBLITE_FIXTURE_CACHE=0` disables it. `BBLITE_FIXTURE_CACHE_STATS=1` prints per-process hits, misses, bypasses,
  publication counts and compiler time. RmlUi fixtures reuse individual PAL objects when flags and inputs match.
  Generated programs (`runGeneratedProgram`) precompile their leading
  `#include <...>` lines once per test process in `artifacts/native-fixture-pch/<pid>/` (removed at exit); each unit
  also compiles a throw of every precompiled class it throws, without which clang-cl copies those exceptions bitwise
  (`test/pch-exception-copies.test.ts`). IR tests that compare a program's output with Node's build with
  `OBSERVE_CONSOLE_FLAGS` (`BBL_IR_OBSERVE_CONSOLE=1`): the IR runtime then prints the console calls the product
  erases.
- `BBLITE_TEST_METAL=1` (macOS) and `BBLITE_TEST_VULKAN=1` (Linux) enable the SDL storage fixtures that need a GPU;
  `BBLITE_TEST_SDL_DIR` names the SDL package they link.
- vcpkg installs: `artifacts/vcpkg-installed/development-full-<key>` (`BBLITE_VCPKG_INSTALLED_ROOT` relocates), reconciled
  once per `scene build`; three most recent per name kept.
- Worktrees: `tools/setup-worktree.ps1 -Path <path> -Branch <branch> [-SharedVcpkg]`; `-Remove` unlinks junctions first.

### Concurrency and caches

| Variable                   | Effect                                                                       |
| -------------------------- | ---------------------------------------------------------------------------- |
| `BBLITE_PARALLEL_COMPILES` | Generation                                                                   |
| `BBLITE_PARALLEL_SCENES`   | Native scenes                                                                |
| `BBLITE_SCENE_BUILD_JOBS`  | Jobs per scene (population default 1)                                        |
| `BBLITE_PARALLEL_PARITY`   | Comparisons (default 8; audio serialized)                                    |
| `BBLITE_NATIVE_CACHE=0`    | Disable ccache (`artifacts/native-cache`, 25 GiB, `BBLITE_NATIVE_CACHE_DIR`) |
| `BBLITE_BAKE_CACHE=0`      | Bypass executed bakes (`artifacts/bake-cache`)                               |

- Defaults use CPU affinity, RAM and Ninja history (`tools/model-build-scheduling.mjs`).
- ccache keys are checkout-relative, so worktrees share hits; a Windows tree with a header path beyond Ninja's
  260-character limit keeps absolute keys, shared within its checkout only. Units read content-addressed
  generated-header folders (`native/native-header-cache.cmake`). The clang-cl PCH precompiles C++20 STL, `<bblite/runtime.hpp>`,
  `<bblite/pal_image.hpp>` (when image codecs are active), and backend C headers via a forced-include exception record
  (`bblite_pch_exceptions.hpp`) for Microsoft-ABI CatchableType copy constructors, sharing cache keys across trees under
  ccache. In development, 64 or more generated units starting with `#include "application.hpp"` use a separate
  clang-cl application PCH. Each PCH's digest keys its consumers; a byte-identical PCH leaves their objects current.
- Other caches: `.cache/assets`, `artifacts/shader-cache` (Tint/DXC).

## Shader compilation

- `process` and `validate` take `--shader d3d12|vulkan|metal|all|reflection`; default is the host target, or `reflection` for Dawn-only builds.
  Dawn needs no offline binaries or DXC. Overrides: `BBLITE_SHADER_TARGET`, `BBLITE_TINT_PATH`, `DXC_PATH`.
- `pwsh -File tools/build-tint.ps1` builds pinned `tint` and bblite-tint into `artifacts/tools/tint/<identity>`.
  `compile-shaders` refuses any tool whose `provenance.json` does not match the checkout's tool sources.

## Build identity

Measured runs verify generated/native digests, the deployed payload and CMake configuration. CMakeLists edits require
`process` before parity. Payload overrides are diagnostic.

## Minimal-size shipping builds

```powershell
npm run demos:release -- --output artifacts/releases
npm run package:demo -- --scene <id> --build-directory <dir>
npm run package:demo -- --platform ios --scene tetris --jobs 3
```

- `demos:release` options: `--scene <id,id>`, `--workers N`, `--jobs N`, `--plan`. Plans/logs: `artifacts/shipping/`;
  receipts hold bytes, hashes, startup results. `@previous/` is preserved.
- Notices are staged through `src/package-output.ts` and `src/package-notices.ts`.
- The desktop packager requires a successful GPU-validation startup with a five-frame limit before publishing. Map sizes with
  `node tools/map-size-report.mjs <executable.map>`.

| Platform | Configuration                                                                                                                |
| -------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Windows  | MSVC, static CRT, SDL_GPU/D3D12, x64-windows-static                                                                          |
| Linux    | Clang/LLD (needs `lld`), SDL_GPU/Vulkan, LTO/strip, no Dawn; glibc, fonts, audio stay system dependencies                    |
| macOS    | Universal x86_64+arm64, SDL_GPU/Metal, LTO/lipo, no Dawn, ad-hoc signing, not notarized; startup runs on the host slice only |
| iOS      | ARM64 iPhone+iPad, SDL_GPU/Metal, unsigned `.app`, startup not run                                                           |

- Manual builds: `BBLITE_MINSIZE=ON`, matching backend/CRT/triplet, trimmed SDL/Dawn/LabSound/RmlUi artifacts; dependency
  flags `-EnableAudio`, `-EnableGamepad`, `-EnableCodecs`, `-EnableSvg`, `-MinSize`, Windows `-StaticRuntime`. Missing
  subsystems and mismatched artifacts refuse. `BBLITE_PCH` is on by default (pass `-DBBLITE_PCH=OFF` to disable); capture is disabled.
- Shipping for speed instead of size (Windows): `BBLITE_MINSIZE_CODE=OFF` beside `BBLITE_MINSIZE=ON`, with the RmlUi of
  `tools/build-rmlui.ps1 -StaticRuntime -EnableSvg -Speed`.
- macOS needs both slices: `--build-directory` and `--arm64-build-directory` (defaults
  `native/build-<id>-min-sdl-x86_64`/`-arm64`); dependency builds take `-MacArchitecture`.
- Linux reduced motion needs a D-Bus desktop portal.

## Updating Babylon Lite

Update pin, package lock, corpus catalog and reference provenance together; then run `npm run test:upstream`, full
generation, `npm run corpus:verify` and validation. Preview with
`npm run corpus:manifest -- --previous-version <version> --previous-commit <sha>` before `--write`.

- Diff the upstream `lab/` inventory between the two commits; new scenes and demos join the catalog's `staged` list until
  registered.
- Lab files the pin fetches instead of committing come from its corpus `tooling` scripts (`src/pinned-lab-materializers.ts`).
- Package modules the pin emits empty (types only) are corpus `packageSources` rows, read as pinned sources.
- A vendored package compiled as program code needs its exact version as a devDependency (`navcat`).
- Error codes (`#N`) are numbered by the package build; tests look them up by message (`test/pinned-errors.ts`).
- The pin's `#` imports resolve per bundler condition (`#coordinate-system`: left-handed by default, right-handed under
  `babylon-lite-rh`). `src/pinned-build-conditions.ts` selects them as an application's bundler does: lowered sources
  fold the selected constants, executed modules and served pages import the selected files. A registry entry's
  `conditions` names them per program; a compiler process builds under Node's own `--conditions` (flags or
  `NODE_OPTIONS`), and `bblitec --condition <name>` starts it under them.
- Corpus scene rows carry the pin's `scene-config.json` `"rightHanded": true` (checked by `corpus:verify`); each
  flagged row registers as the right-handed twin of the scene its file imports.

## API coverage

```powershell
npm run api -- report --run
npm run api -- report --filter BoxOptions
npm run api -- check
npm run api -- diff --baseline <previous-snapshot.json>
npm run api -- snapshot --write
```

- Inventory: [`upstream/babylon-lite-api.json`](../upstream/babylon-lite-api.json), generated from the pinned
  `index.d.ts` (fingerprints include type dependencies). Semantic cases: [`upstream/api-coverage.json`](../upstream/api-coverage.json)
  with `id`, `level` (`generation|native|parity|refusal`), `scope`, `limitations`, `test: {file, name}`,
  `targets: [{id, fingerprint}]`.
- `report --run` collects evidence from all tests and registered scenes, then runs semantic cases; failed tests or
  missing receipts block publication. `report` alone reuses receipts. Output: `artifacts/api-coverage` (`--output`).
- Only successful lowering, generated pinned bodies, entry adapters and semantic cases earn credit; there is no PAL
  completion percentage. Snapshot drift from the pin is checked by `api check` inside `npm run test:upstream`.

## Windows troubleshooting

| Failure                  | Action                                                                         |
| ------------------------ | ------------------------------------------------------------------------------ |
| Missing tools            | `npm run doctor`; check path overrides                                         |
| LNK1168                  | Stop the process holding the executable                                        |
| Long vcpkg paths         | Short `--x-buildtrees-root`                                                    |
| Wrong compiler/generator | Recreate the build tree                                                        |
| Stale binary/payload     | `process` the scene                                                            |
| Stale dist writer lock   | Confirm the PID stopped, delete `artifacts/.dist-writer.lock`, `npm run build` |
