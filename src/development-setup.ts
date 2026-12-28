/**
 * The development environment the scene commands build in: the tools, the
 * pinned dependencies and the backend selection, resolved once per process;
 * its preflight (`scene -- doctor`) and its installation (`scene -- setup`).
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { CompiledBackend } from "./tooling/backends.js";
import { runChecked as run } from "./tooling/logged-process.js";
import {
    canonicalDevelopmentCompiler,
    developmentTriplet,
    hostOfflineShaderTarget,
    backendShaderTarget,
    selectedCompiledBackend,
    type OfflineShaderTarget,
} from "./build-options.js";
import { resolveBrowserPath } from "./browser-path.js";
import {
    dependencyPatchRecords,
    discoverDevelopmentTools,
    discoverWindowsBuildTools,
    macOsSdkArguments,
    type DependencyPatchRecord,
    type DevelopmentTools,
    type WindowsBuildTools,
} from "./development-tools.js";
import { checkPatchInventory } from "./patch-inventory.js";
import {
    developmentVcpkgInstall,
    installVcpkgManifest,
    type VcpkgManifestInstall,
} from "./vcpkg-install.js";

/**
 * The generator, toolchain environment and backend selection every scene
 * shares. Resolving it per scene meant running `vswhere` and rebuilding
 * the MSVC environment once per scene for one answer, and the backend
 * validation only reported a bad `BBLITE_BACKEND` once the first scene
 * reached it.
 */
interface SharedBuildSetup {
    cmake: string;
    environment: NodeJS.ProcessEnv;
    sdkArguments: string[];
    generator: string;
    windows: WindowsBuildTools | undefined;
    backend: CompiledBackend;
    tools: DevelopmentTools;
    vcpkg:
        | {
              root: string;
              toolchain: string;
              install: VcpkgManifestInstall;
          }
        | undefined;
}

let sharedBuildSetup: SharedBuildSetup | undefined;

let sharedDevelopmentTools: DevelopmentTools | undefined;

let sharedPatchRecords: DependencyPatchRecord[] | undefined;

let sharedWindowsBuildTools: WindowsBuildTools | undefined;

function currentDevelopmentTools(): DevelopmentTools {
    sharedDevelopmentTools ??= discoverDevelopmentTools();
    return sharedDevelopmentTools;
}

function currentPatchRecords(): DependencyPatchRecord[] {
    sharedPatchRecords ??= dependencyPatchRecords(currentDevelopmentTools());
    return sharedPatchRecords;
}

function currentWindowsBuildTools(): WindowsBuildTools {
    const tools = currentDevelopmentTools();
    sharedWindowsBuildTools ??= discoverWindowsBuildTools(
        canonicalDevelopmentCompiler(process.env.BBLITE_DEV_COMPILER ?? "auto"),
        tools.visualStudioRoot
            ? {
                  environment: {
                      ...process.env,
                      VSINSTALLDIR: tools.visualStudioRoot,
                  },
              }
            : {},
    );
    return sharedWindowsBuildTools;
}

export function buildSetup(): SharedBuildSetup {
    if (sharedBuildSetup) return sharedBuildSetup;
    const generator = process.env.BBLITE_CMAKE_GENERATOR ?? "Ninja";
    const windows =
        process.platform === "win32" && generator === "Ninja"
            ? currentWindowsBuildTools()
            : undefined;
    const tools = currentDevelopmentTools();
    if (!tools.cmake) {
        throw new Error(
            "CMake was not found. Install CMake or set CMAKE_COMMAND (see docs/development.md#setup).",
        );
    }
    // Backend selection: BOTH (the dual-backend differential binary) for
    // development. A missing pinned Dawn install is an incomplete dev setup,
    // not a reason to silently reduce validation to SDL_GPU. Set
    // BBLITE_BACKEND=SDL_GPU|DAWN|BOTH to override;
    // BBLITE_GPU_BACKEND still selects at runtime in BOTH builds.
    const backend = selectedCompiledBackend();
    if ((backend === "DAWN" || backend === "BOTH") && !tools.dawnInstalled) {
        throw new Error(
            `BBLITE_BACKEND=${backend} requires pinned Dawn at ${tools.dawnDirectory}. Run 'npm run dev:setup'.`,
        );
    }
    const needsVcpkg = !process.env.BBLITE_SDL_DIR;
    if (
        needsVcpkg &&
        (!tools.vcpkgRoot || !tools.vcpkg || !tools.vcpkgToolchain)
    ) {
        throw new Error(
            "vcpkg was not found. Install the Visual Studio vcpkg component, set VCPKG_ROOT, or run with BBLITE_SDL_DIR for a shipping SDL tree.",
        );
    }
    const vcpkg = !needsVcpkg
        ? undefined
        : {
              root: tools.vcpkgRoot!,
              toolchain: tools.vcpkgToolchain!,
              install: developmentVcpkgInstall(),
          };
    const environment: NodeJS.ProcessEnv = {
        ...(windows?.environment ?? setupEnvironment(tools)),
        CMAKE_COMMAND: tools.cmake,
        ...(vcpkg ? { VCPKG_ROOT: vcpkg.root } : {}),
        ...(tools.bbliteTint ? { BBLITE_TINT_PATH: tools.bbliteTint } : {}),
        ...(tools.dxc ? { DXC_PATH: tools.dxc } : {}),
    };
    sharedBuildSetup = {
        cmake: tools.cmake,
        environment,
        sdkArguments: macOsSdkArguments({ environment }),
        generator,
        windows,
        backend,
        tools,
        vcpkg,
    };
    return sharedBuildSetup;
}

/** The one offline shader format this host compiles, or the override. */
export function shaderTarget(): OfflineShaderTarget {
    return backendShaderTarget(
        selectedCompiledBackend(),
        process.platform,
        process.env["BBLITE_SHADER_TARGET"],
    );
}

interface DevelopmentCheck {
    label: string;
    path?: string;
    problem?: string;
}

interface PreflightScope {
    browser: boolean;
    labSound: boolean;
    rmlUi: boolean;
    shaders: boolean;
}

/** The stale record that makes a built pinned artifact count as not installed. */
function staleRecord(
    records: readonly DependencyPatchRecord[],
    library: DependencyPatchRecord["library"],
): DependencyPatchRecord | undefined {
    return records.find(
        (record) =>
            record.library === library && record.state.state === "stale",
    );
}

/** A pinned artifact's check: its path, or why it is not installed. */
function artifactCheck(
    label: string,
    built: boolean,
    records: readonly DependencyPatchRecord[],
    library: DependencyPatchRecord["library"],
    directory: string,
): DevelopmentCheck {
    const stale = staleRecord(records, library);
    return built && !stale
        ? { label, path: directory }
        : { label, problem: stale?.message ?? `not built at ${directory}` };
}

function developmentChecks(scope: PreflightScope): DevelopmentCheck[] {
    const tools = currentDevelopmentTools();
    const records = currentPatchRecords();
    const checks: DevelopmentCheck[] = [
        { label: "Node.js", path: process.execPath },
        {
            label: "CMake",
            ...(tools.cmake
                ? { path: tools.cmake }
                : {
                      problem: "not found (install CMake or set CMAKE_COMMAND)",
                  }),
        },
    ];
    const generator = process.env.BBLITE_CMAKE_GENERATOR ?? "Ninja";
    if (process.platform === "win32" && generator === "Ninja") {
        try {
            const windows = currentWindowsBuildTools();
            checks.push(
                { label: "Ninja", path: windows.ninja },
                { label: "C++ compiler", path: windows.compiler },
            );
        } catch (error) {
            checks.push({
                label: "Visual Studio C++/Ninja",
                problem: (error as Error).message,
            });
        }
    } else if (process.platform !== "win32") {
        checks.push({
            label: "C++ compiler",
            ...(tools.cxx
                ? { path: tools.cxx }
                : {
                      problem:
                          "C++ compiler was not found; install Clang or set CXX",
                  }),
        });
        if (generator === "Ninja") {
            checks.push({
                label: "Ninja",
                ...(tools.ninja
                    ? { path: tools.ninja }
                    : { problem: "ninja was not found" }),
            });
        }
    }
    if (!process.env.BBLITE_SDL_DIR) {
        checks.push({
            label: "vcpkg",
            ...(tools.vcpkg && tools.vcpkgToolchain
                ? { path: tools.vcpkg }
                : {
                      problem:
                          "not found (install the Visual Studio vcpkg component or set VCPKG_ROOT)",
                  }),
        });
    }
    let backend: CompiledBackend | undefined;
    try {
        backend = selectedCompiledBackend();
    } catch (error) {
        checks.push({ label: "backend", problem: (error as Error).message });
    }
    if (backend === "DAWN" || backend === "BOTH") {
        checks.push(
            artifactCheck(
                "Dawn",
                tools.dawnInstalled,
                records,
                "dawn",
                tools.dawnDirectory,
            ),
        );
    }
    if (scope.shaders && backend !== undefined) {
        const target = shaderTarget();
        if (target === "d3d12" || target === "all") {
            checks.push({
                label: "DXC",
                ...(tools.dxc
                    ? { path: tools.dxc }
                    : { problem: `not installed for shader target ${target}` }),
            });
        }
        checks.push({
            label: "bblite-tint",
            ...(tools.bbliteTint
                ? { path: tools.bbliteTint }
                : {
                      problem:
                          "not built from this checkout's tools/tint-sdl; run pwsh -File tools/build-tint.ps1",
                  }),
        });
    }
    if (scope.labSound) {
        checks.push(
            artifactCheck(
                "LabSound",
                tools.labSoundInstalled,
                records,
                "labsound",
                tools.labSoundDirectory,
            ),
        );
    }
    if (scope.rmlUi) {
        checks.push(
            artifactCheck(
                "RmlUi",
                tools.rmlUiInstalled,
                records,
                "rmlui",
                tools.rmlUiDirectory,
            ),
        );
    }
    if (scope.browser) {
        try {
            checks.push({
                label: "Chromium",
                path: resolveBrowserPath(),
            });
        } catch (error) {
            checks.push({
                label: "Chromium",
                problem: (error as Error).message,
            });
        }
    }
    return checks;
}

export function requireDevelopmentPreflight(scope: PreflightScope): void {
    const failures = developmentChecks(scope).filter((check) => check.problem);
    if (failures.length > 0) {
        throw new Error(
            `Development preflight failed before generation/build:\n${failures
                .map((check) => `  - ${check.label}: ${check.problem}`)
                .join("\n")}\nRun 'npm run dev:setup', then 'npm run doctor'.`,
        );
    }
    buildSetup();
}

export function runDoctor(): void {
    const checks = [
        ...developmentChecks({
            browser: true,
            labSound: true,
            rmlUi: true,
            shaders: true,
        }),
        ...checkPatchInventory().map((problem): DevelopmentCheck => ({
            label: "patch inventory",
            problem,
        })),
    ];
    for (const record of currentPatchRecords()) {
        if (record.message && record.state.state !== "stale")
            console.log(`WARN    ${record.library}: ${record.message}`);
    }
    for (const check of checks) {
        console.log(
            `${check.problem ? "MISSING" : "OK     "} ${check.label}: ${
                check.problem ?? check.path
            }`,
        );
    }
    const failures = checks.filter((check) => check.problem);
    if (failures.length > 0) {
        throw new Error(
            `doctor: ${failures.length} development prerequisite(s) missing. Run 'npm run dev:setup'.`,
        );
    }
    console.log("doctor: full development environment ready.");
}

function setupEnvironment(tools: DevelopmentTools): NodeJS.ProcessEnv {
    return {
        ...process.env,
        ...(tools.cmake ? { CMAKE_COMMAND: tools.cmake } : {}),
        ...(tools.vcpkgRoot ? { VCPKG_ROOT: tools.vcpkgRoot } : {}),
        ...(tools.cc ? { CC: tools.cc } : {}),
        ...(tools.cxx ? { CXX: tools.cxx } : {}),
    };
}

export function runDevelopmentSetup(): void {
    if (
        process.platform !== "win32" &&
        process.platform !== "linux" &&
        process.platform !== "darwin"
    ) {
        throw new Error(
            "dev:setup supports Windows, Linux and macOS; install host tools manually on this platform and run 'npm run doctor'.",
        );
    }
    const tools = discoverDevelopmentTools();
    const bootstrapMissing = [
        ["CMake", tools.cmake],
        ["vcpkg", tools.vcpkg],
        ["PowerShell", tools.powershell],
        ["git", tools.git],
        ...(process.platform !== "win32"
            ? [
                  ["Clang (or CC)", tools.cc],
                  ["Clang++ (or CXX)", tools.cxx],
              ]
            : []),
    ].filter((entry) => !entry[1]);
    if (bootstrapMissing.length > 0) {
        throw new Error(
            `dev:setup needs ${bootstrapMissing.map(([label]) => label).join(", ")}. See docs/development.md#setup for host prerequisites.`,
        );
    }
    const environment = setupEnvironment(tools);
    installVcpkgManifest(tools.vcpkg!, developmentVcpkgInstall(), environment);
    const pinnedDxc = resolve(
        "tools",
        "shader-compiler",
        "vcpkg_installed",
        developmentTriplet(),
        "tools",
        "directx-dxc",
        process.platform === "win32" ? "dxc.exe" : "dxc",
    );
    if (
        hostOfflineShaderTarget(process.platform) !== "metal" &&
        !existsSync(pinnedDxc)
    ) {
        run(
            tools.vcpkg!,
            [
                "install",
                `--x-manifest-root=${resolve("tools", "shader-compiler")}`,
                `--x-install-root=${resolve(
                    "tools",
                    "shader-compiler",
                    "vcpkg_installed",
                )}`,
                `--triplet=${developmentTriplet()}`,
            ],
            environment,
        );
    }
    // A stale source/patch record makes its artifact count as not installed,
    // so it is rebuilt below; an unrecorded one is reported and kept.
    const records = dependencyPatchRecords(tools);
    for (const record of records) {
        if (record.message) console.log(`setup: ${record.message}`);
    }
    const buildPinned = (installed: boolean, script: string): void => {
        if (!installed) {
            run(
                tools.powershell!,
                ["-File", script, "-CMake", tools.cmake!],
                environment,
            );
        }
    };
    buildPinned(
        tools.dawnInstalled && !staleRecord(records, "dawn"),
        "tools/build-dawn.ps1",
    );
    buildPinned(!!tools.bbliteTint, "tools/build-tint.ps1");
    buildPinned(
        tools.labSoundInstalled && !staleRecord(records, "labsound"),
        "tools/build-labsound.ps1",
    );
    buildPinned(
        tools.rmlUiInstalled && !staleRecord(records, "rmlui"),
        "tools/build-rmlui.ps1",
    );
    if (!tools.ccache && process.platform === "win32") {
        run(
            tools.powershell!,
            ["-File", "tools/install-ccache.ps1"],
            environment,
        );
    }
    sharedBuildSetup = undefined;
    sharedDevelopmentTools = undefined;
    sharedPatchRecords = undefined;
    sharedWindowsBuildTools = undefined;
    runDoctor();
}
