import {
    existsSync,
    mkdirSync,
    readFileSync,
    renameSync,
    writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
    discoverDevelopmentTools,
    discoverWindowsBuildTools,
    type WindowsBuildTools,
} from "./development-tools.js";
import {
    developmentTriplet,
    hostOfflineShaderTarget,
} from "./build-options.js";
import {
    historicalBuildCostMs,
    orderByHistoricalCost,
} from "./build-scheduling.js";
import { holdDistLock } from "./dist-lock.js";
import { applicationScenes, type SceneDefinition } from "./scene-registry.js";
import { compilerProcessBudget, runConcurrently } from "./run-concurrently.js";
import { flagNumber, isMainModule, parseFlags } from "./tooling/flags.js";
import {
    installVcpkgManifestAsync,
    vcpkgInstallDirectory,
    vcpkgManifestHash,
    type VcpkgManifestInstall,
} from "./vcpkg-install.js";
import { buildShippingTree, shippingBuildState } from "./shipping-iteration.js";
import {
    contentDigest,
    hashEntries,
    toolIdentity,
    writeJsonRecord,
} from "./tooling/records.js";
import { runLoggedProcess } from "./tooling/logged-process.js";
import {
    MAC_ARCHITECTURES,
    type MacArchitecture,
    shippingBuildDirectory,
} from "./scene-trees.js";
import { shippingPlatform, type ShippingPlatform } from "./package-demo.js";
import {
    writeShippingProfile,
    type ShippingFeatures,
} from "./shipping-profile.js";

export function selectShippingScenes(
    selection: string | undefined,
): readonly SceneDefinition[] {
    if (selection === undefined || selection === "all")
        return applicationScenes;
    const ids = selection.split(",");
    if (new Set(ids).size !== ids.length)
        throw new Error("Duplicate shipping scene.");
    return ids.map((id) => {
        const scene = applicationScenes.find((scene) => scene.id === id);
        if (!scene)
            throw new Error(
                `Unknown application demo '${id}'. Use --scene all or registered application IDs.`,
            );
        return scene;
    });
}

export interface ShippingScene extends ShippingFeatures {
    id: string;
    platform: ShippingPlatform;
    macArchitecture?: MacArchitecture | undefined;
    triplet: string;
    name: string;
    output: string;
    buildDirectory: string;
    sdlDirectory: string;
    labSoundDirectory: string;
    rmlUiDirectory: string;
    installedDirectory: string;
}

export function shippingPlan(
    root: string,
    inputs: readonly { scene: SceneDefinition; reached: ShippingFeatures }[],
    installRoot = resolve(root, "artifacts/vcpkg-installed"),
    platform: ShippingPlatform = shippingPlatform(),
): { scenes: ShippingScene[]; profiles: VcpkgManifestInstall[] } {
    const profiles = new Map<string, VcpkgManifestInstall>();
    const manifestHash = vcpkgManifestHash();
    const architectures =
        platform === "darwin" ? MAC_ARCHITECTURES : [undefined];
    const scenes = inputs.flatMap(({ scene, reached }) =>
        architectures.map((macArchitecture) => {
            const triplet =
                platform === "win32"
                    ? "x64-windows-static"
                    : developmentTriplet(
                          platform,
                          macArchitecture === "arm64" ? "arm64" : "x64",
                      );
            const suffix = macArchitecture ? `-${macArchitecture}` : "";
            if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(scene.id))
                throw new Error(`Invalid shipping scene ID '${scene.id}'.`);
            const codecs = [...reached.codecs].sort();
            // SDL_image's static registry pulls every enabled decoder into consumers.
            // Other manifest features may share an install only within this codec set.
            const installedDirectory = vcpkgInstallDirectory(
                installRoot,
                `shipping-demo-${codecs.join("-") || "core"}${suffix}`,
            );
            const previous = profiles.get(installedDirectory);
            profiles.set(installedDirectory, {
                installedDirectory,
                triplet,
                features: [
                    ...new Set([
                        ...(previous?.features ?? []),
                        ...reached.features,
                    ]),
                ].sort(),
            });
            const has = (feature: string): boolean =>
                reached.runtime.includes(feature);
            const sdl = [
                has("audio:engine") ? "audio" : "",
                has("input:gamepad") ? "gamepad" : "",
            ].filter(Boolean);
            return {
                ...reached,
                id: scene.id,
                name: scene.name,
                platform,
                macArchitecture,
                triplet,
                output: resolve(root, scene.output),
                buildDirectory: resolve(
                    root,
                    shippingBuildDirectory(scene.id, macArchitecture),
                ),
                installedDirectory,
                sdlDirectory: resolve(
                    root,
                    `artifacts/tools/sdl-min${sdl.length ? `-${sdl.join("-")}` : ""}${suffix}`,
                ),
                labSoundDirectory: resolve(
                    root,
                    `artifacts/tools/labsound-static${has("audio:decoded-buffer") ? "-codecs" : ""}${suffix}`,
                ),
                rmlUiDirectory: resolve(
                    root,
                    `artifacts/tools/freetype-${triplet}-${manifestHash}/rmlui-static${has("ui:inline-svg") ? "-svg" : ""}${suffix}`,
                ),
            };
        }),
    );
    return { scenes, profiles: [...profiles.values()] };
}

export function shippingConfigureArguments(
    root: string,
    scene: ShippingScene,
    toolchain: Pick<WindowsBuildTools, "compiler" | "ninja">,
    vcpkgToolchain: string,
): string[] {
    return [
        "-S",
        resolve(root, "native"),
        "-B",
        scene.buildDirectory,
        "-G",
        "Ninja",
        `-DCMAKE_MAKE_PROGRAM=${toolchain.ninja}`,
        `-DCMAKE_CXX_COMPILER=${toolchain.compiler}`,
        "-DCMAKE_BUILD_TYPE=Release",
        ...(scene.macArchitecture
            ? [`-DCMAKE_OSX_ARCHITECTURES=${scene.macArchitecture}`]
            : []),
        ...(scene.platform === "win32"
            ? [
                  "-DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded",
                  "-DBBLITE_NATIVE_CACHE=OFF",
              ]
            : ["-DCMAKE_SKIP_RPATH=ON"]),
        `-DCMAKE_TOOLCHAIN_FILE=${vcpkgToolchain}`,
        `-DVCPKG_TARGET_TRIPLET=${scene.triplet}`,
        "-DVCPKG_MANIFEST_INSTALL=OFF",
        `-DVCPKG_INSTALLED_DIR=${scene.installedDirectory}`,
        "-DBBLITE_MINSIZE=ON",
        "-DBBLITE_BACKEND=SDL_GPU",
        "-DBBLITE_VISUAL_CAPTURE=OFF",
        "-DBBLITE_AUDIO_CAPTURE=OFF",
        `-DBBLITE_GENERATED_DIR=${scene.output}`,
        `-DBBLITE_SDL_DIR=${scene.sdlDirectory}`,
        `-DBBLITE_LABSOUND_DIR=${scene.labSoundDirectory}`,
        `-DBBLITE_RMLUI_DIR=${scene.rmlUiDirectory}`,
    ];
}

interface PackageSize {
    scene: string;
    exeBytes: number;
    zipBytes: number;
    previousExeBytes: number | null;
    previousZipBytes: number | null;
}

export function packageSizeReport(
    receipts: readonly PackageSize[],
    platform: ShippingPlatform = shippingPlatform(),
): string {
    const mib = (bytes: number): string => (bytes / 2 ** 20).toFixed(2);
    const delta = (current: number, previous: number | null): string =>
        previous === null
            ? "New"
            : `${current >= previous ? "+" : ""}${mib(current - previous)} MiB${previous > 0 ? ` (${((current / previous - 1) * 100).toFixed(1)}%)` : ""}`;
    return [
        "# Minimal application packages",
        "",
        platform === "win32"
            ? "Windows x64, MSVC, static CRT, SDL_GPU / Direct3D 12, BBLITE_MINSIZE. Capture is disabled."
            : `${platform === "darwin" ? "macOS universal (x86_64 + arm64), SDL_GPU / Metal" : "Linux x64, SDL_GPU / Vulkan"}, static project libraries, BBLITE_MINSIZE. Capture is disabled.`,
        "",
        "Each package exited successfully in its GPU-validation startup check (five-frame limit). Previous packages are retained under `.replaced/`; exact bytes and SHA-256 hashes are in the package JSON receipts.",
        "",
        "Changes compare with the packages replaced by this run; any separate `@previous/` comparison baseline remains untouched.",
        "",
        "| Demo | EXE MiB | EXE change | ZIP MiB | ZIP change |",
        "| --- | ---: | ---: | ---: | ---: |",
        ...receipts.map(
            (row) =>
                `| ${row.scene} | ${mib(row.exeBytes)} | ${delta(row.exeBytes, row.previousExeBytes)} | ${mib(row.zipBytes)} | ${delta(row.zipBytes, row.previousZipBytes)} |`,
        ),
        "",
        "Sizes use MiB (1,048,576 bytes). Growth is reported without an exemption; startup checks do not establish gameplay fidelity.",
        "",
    ].join("\n");
}

async function main(): Promise<void> {
    const flags = parseFlags(
        process.argv.slice(2),
        {
            value: [
                "--scene",
                "--output",
                "--workers",
                "--jobs",
                "--platform",
                "--sdk",
                "--device",
                "--abi",
                "--backend",
            ],
            boolean: ["--plan", "--help"],
        },
        "shipping-demos",
    );
    if (flags.flags.has("--help")) {
        console.log(
            "npm run demos:release -- [--scene all|id,id] [--output directory] [--workers N] [--jobs N] [--plan]\nAndroid: --platform android --sdk directory --device serial [--abi arm64-v8a|x86_64] [--backend sdl_gpu|dawn].\niOS: --platform ios on macOS with DEVELOPER_DIR selecting Xcode/iOS SDK 16.4+. Produces unsigned, trimmed ARM64 iPhone/iPad SDL_GPU bundles; no device startup qualification.\nMobile packages run sequentially (--workers 1).\n--plan generates the selected scenes (skipped when current) and describes the packages without building dependencies or packaging.",
        );
        return;
    }
    const requestedPlatform = flags.values.get("--platform") ?? "host";
    if (
        requestedPlatform !== "host" &&
        requestedPlatform !== "android" &&
        requestedPlatform !== "ios"
    )
        throw new Error("--platform must be host, android or ios.");
    if (requestedPlatform !== "host") {
        const { runMobilePackages } = await import("./shipping-mobile.js");
        await runMobilePackages(
            requestedPlatform,
            selectShippingScenes(flags.values.get("--scene")),
            flags.values,
            flags.flags.has("--plan"),
        );
        return;
    }
    if (flags.values.has("--backend"))
        throw new Error(
            "--backend selects Android packages; host shipping uses SDL_GPU.",
        );
    const platform = shippingPlatform();
    const positive = (name: string, fallback: number): number => {
        const value = flagNumber(flags, name, "shipping-demos") ?? fallback;
        if (!Number.isInteger(value) || value < 1)
            throw new Error(`${name} must be a positive integer.`);
        return value;
    };
    const selected = selectShippingScenes(flags.values.get("--scene"));
    const budget = compilerProcessBudget();
    const workers = positive(
        "--workers",
        Math.max(
            1,
            Math.min(
                selected.length,
                6,
                Math.floor(budget / positive("--jobs", 1)),
            ),
        ),
    );
    const jobs = positive("--jobs", Math.max(1, Math.floor(budget / workers)));
    const root = process.cwd();
    const output = resolve(
        root,
        flags.values.get("--output") ?? "artifacts/releases",
    );
    const tools = discoverDevelopmentTools();
    const { cmake, vcpkg, vcpkgToolchain, powershell } = tools;
    if (!cmake || !vcpkg || !vcpkgToolchain || !powershell)
        throw new Error(
            "Shipping requires CMake, vcpkg and PowerShell; run npm run doctor.",
        );
    const windows =
        platform === "win32" ? discoverWindowsBuildTools("msvc") : undefined;
    if (!windows && (!tools.cxx || !tools.ninja))
        throw new Error(
            "Unix shipping requires Clang and Ninja; run npm run doctor.",
        );
    const toolchain = windows ?? { compiler: tools.cxx!, ninja: tools.ninja! };
    holdDistLock("shipping-demos");
    const environment: NodeJS.ProcessEnv = {
        ...process.env,
        ...windows?.environment,
        CMAKE_COMMAND: cmake,
        VCPKG_ROOT: tools.vcpkgRoot,
        VSINSTALLDIR: windows?.visualStudioRoot,
        BBLITE_BACKEND: "SDL_GPU",
    };
    const logs = resolve(
        root,
        "artifacts/shipping",
        `${new Date().toISOString().replaceAll(/[:.]/g, "-")}-${process.pid}`,
    );
    mkdirSync(logs, { recursive: true });
    const results: { stage: string; id: string; exit: number; log: string }[] =
        [];
    const run = async (
        stage: string,
        id: string,
        command: string,
        args: string[],
    ): Promise<void> => {
        const log = join(logs, `${stage}-${id}.log`);
        console.log(`${stage} ${id}: running`);
        let exit = 1;
        try {
            exit = await runLoggedProcess(command, args, log, {
                cwd: root,
                env: environment,
            });
        } finally {
            results.push({ stage, id, exit, log });
            writeJsonRecord(join(logs, "results.json"), results);
        }
        if (exit !== 0)
            throw new Error(`${stage} ${id} exited ${exit}; see ${log}`);
        console.log(`${stage} ${id}: PASS`);
    };
    const moduleDirectory = dirname(fileURLToPath(import.meta.url));
    // The plan reads each scene's generated features, so --plan generates too:
    // a current tree costs a stamp check, and a missing or stale one would
    // describe packages the build would not make.
    await runConcurrently(
        selected,
        workers,
        (scene) => scene.id,
        (scene) =>
            run("generate", scene.id, process.execPath, [
                join(moduleDirectory, "scene-command.js"),
                "compile",
                scene.id,
            ]),
    );
    const inputs = selected.map((scene) => ({
        scene,
        reached: writeShippingProfile(
            cmake,
            scene.output,
            join(logs, `${scene.id}.profile`),
        ),
    }));
    const plan = shippingPlan(
        root,
        inputs,
        resolve(
            root,
            process.env.BBLITE_VCPKG_INSTALLED_ROOT ??
                "artifacts/vcpkg-installed",
        ),
    );
    writeJsonRecord(join(logs, "plan.json"), plan);
    if (flags.flags.has("--plan")) {
        console.log(JSON.stringify(plan, null, 2));
        return;
    }
    const buildId = (scene: ShippingScene): string =>
        `${scene.id}${scene.macArchitecture ? `-${scene.macArchitecture}` : ""}`;
    const toolKey = hashEntries([
        ...[cmake, tools.cc, toolchain.compiler, toolchain.ninja, vcpkg].map(
            toolIdentity,
        ),
        contentDigest(vcpkgToolchain),
        ...[
            "CMAKE_GENERATOR",
            "CMAKE_GENERATOR_PLATFORM",
            "CMAKE_GENERATOR_TOOLSET",
            "CMAKE_GENERATOR_INSTANCE",
            "INCLUDE",
            "LIB",
            "CL",
            "_CL_",
            "DEVELOPER_DIR",
            "SDKROOT",
            "MACOSX_DEPLOYMENT_TARGET",
            "WindowsSDKVersion",
            "CFLAGS",
            "CXXFLAGS",
            "LDFLAGS",
        ].map((name) => `${name}=${environment[name] ?? ""}`),
    ]);
    const builds = plan.scenes.map((scene) => {
        const args = shippingConfigureArguments(
            root,
            scene,
            toolchain,
            vcpkgToolchain,
        );
        const profile = plan.profiles.find(
            (item) => item.installedDirectory === scene.installedDirectory,
        )!;
        const stamps: string[] = [];
        return {
            scene,
            args,
            state: shippingBuildState(
                root,
                scene,
                args,
                toolKey,
                profile.features,
            ),
            stamps,
        };
    });
    interface DependencyJob {
        key: string;
        label: string;
        library: string;
        directory: string;
        scene: ShippingScene;
        options: string[];
    }

    const earlyDeps = new Map<string, DependencyJob>();
    const rmlDeps = new Map<string, DependencyJob>();
    for (const { scene } of builds) {
        const has = (feature: string): boolean =>
            scene.runtime.includes(feature);
        if (!earlyDeps.has(scene.sdlDirectory)) {
            earlyDeps.set(scene.sdlDirectory, {
                key: scene.sdlDirectory,
                label: `${buildId(scene)}-sdl3`,
                library: "sdl3",
                directory: scene.sdlDirectory,
                scene,
                options: [
                    ...(has("audio:engine") ? ["-EnableAudio"] : []),
                    ...(has("input:gamepad") ? ["-EnableGamepad"] : []),
                ],
            });
        }
        if (has("audio:engine") && !earlyDeps.has(scene.labSoundDirectory)) {
            earlyDeps.set(scene.labSoundDirectory, {
                key: scene.labSoundDirectory,
                label: `${buildId(scene)}-labsound`,
                library: "labsound",
                directory: scene.labSoundDirectory,
                scene,
                options: has("audio:decoded-buffer") ? ["-EnableCodecs"] : [],
            });
        }
        if (has("ui:rml") && !rmlDeps.has(scene.rmlUiDirectory)) {
            rmlDeps.set(scene.rmlUiDirectory, {
                key: scene.rmlUiDirectory,
                label: `${buildId(scene)}-rmlui`,
                library: "rmlui",
                directory: scene.rmlUiDirectory,
                scene,
                options: [
                    "-FreetypeRoot",
                    join(scene.installedDirectory, scene.triplet),
                    ...(has("ui:inline-svg") ? ["-EnableSvg"] : []),
                ],
            });
        }
    }

    const installs = new Map<string, string>();
    const prepared = new Map<string, string>();
    const prepareDependency = async (job: DependencyJob): Promise<void> => {
        await run("dependency", job.label, powershell, [
            "-NoProfile",
            "-File",
            resolve(root, "tools/prepare-shipping-dependency.ps1"),
            "-Library",
            job.library,
            "-OutputDirectory",
            job.directory,
            "-ToolchainIdentity",
            hashEntries([toolKey, job.scene.platform, job.scene.triplet]),
            "-Jobs",
            String(jobs),
            ...(job.scene.macArchitecture
                ? ["-MacArchitecture", job.scene.macArchitecture]
                : []),
            ...job.options,
        ]);
        prepared.set(
            job.directory,
            contentDigest(join(job.directory, "dependency-build-inputs.txt")),
        );
    };

    // Independent vcpkg profiles and non-FreeType dependencies (SDL3, LabSound)
    // run concurrently; RmlUi waits for vcpkg to populate FreeType/LunaSVG.
    await Promise.all([
        runConcurrently(
            plan.profiles,
            Math.max(1, Math.min(workers, plan.profiles.length)),
            (profile) => basename(profile.installedDirectory),
            async (profile) => {
                const profileId = basename(profile.installedDirectory);
                const log = join(logs, `vcpkg-${profileId}.log`);
                console.log(`vcpkg ${profileId}: running`);
                let exit = 1;
                try {
                    const stamp = await installVcpkgManifestAsync(
                        vcpkg,
                        profile,
                        environment,
                        toolKey,
                        log,
                    );
                    installs.set(profile.installedDirectory, stamp);
                    exit = 0;
                    console.log(`vcpkg ${profileId}: PASS`);
                } finally {
                    results.push({ stage: "vcpkg", id: profileId, exit, log });
                    writeJsonRecord(join(logs, "results.json"), results);
                }
            },
        ),
        runConcurrently(
            [...earlyDeps.values()],
            Math.max(1, Math.min(workers, earlyDeps.size)),
            (job) => job.label,
            prepareDependency,
        ),
    ]);
    if (rmlDeps.size > 0) {
        await runConcurrently(
            [...rmlDeps.values()],
            Math.max(1, Math.min(workers, rmlDeps.size)),
            (job) => job.label,
            prepareDependency,
        );
    }

    for (const { scene, stamps } of builds) {
        const has = (feature: string): boolean =>
            scene.runtime.includes(feature);
        stamps.push(installs.get(scene.installedDirectory)!);
        stamps.push(prepared.get(scene.sdlDirectory)!);
        if (has("audio:engine")) {
            stamps.push(prepared.get(scene.labSoundDirectory)!);
        }
        if (has("ui:rml")) {
            stamps.push(prepared.get(scene.rmlUiDirectory)!);
        }
    }

    const shaderLog = join(logs, "shaders-all.log");
    let shaderExit = 1;
    try {
        const {
            compileOfflineShaders,
            formatShaderCompilation,
            generatedShaderDirectories,
        } = await import("./compile-shaders.js");
        const summary = formatShaderCompilation(
            await compileOfflineShaders({
                directories: [
                    ...new Set(
                        plan.scenes.flatMap((scene) =>
                            generatedShaderDirectories(root, scene.id),
                        ),
                    ),
                ],
                target: hostOfflineShaderTarget(platform),
                tools,
                environment,
            }),
        );
        writeFileSync(shaderLog, summary + "\n");
        console.log(summary);
        shaderExit = 0;
    } catch (error) {
        writeFileSync(
            shaderLog,
            error instanceof Error
                ? (error.stack ?? error.message)
                : String(error),
        );
        throw error;
    } finally {
        results.push({
            stage: "shaders",
            id: "all",
            exit: shaderExit,
            log: shaderLog,
        });
        writeJsonRecord(join(logs, "results.json"), results);
    }
    const scheduledBuilds = orderByHistoricalCost(builds, ({ scene }) =>
        historicalBuildCostMs(scene.buildDirectory, "Ninja"),
    );
    await runConcurrently(
        scheduledBuilds,
        workers,
        ({ scene }) => buildId(scene),
        ({ scene, args, state, stamps }) =>
            buildShippingTree(
                root,
                scene,
                args,
                state,
                hashEntries(stamps),
                jobs,
                (stage, commandArgs) =>
                    run(stage, buildId(scene), cmake, commandArgs),
            ),
        { completed: "built" },
    );
    const packageScenes = plan.scenes.filter(
        (scene) => scene.macArchitecture !== "arm64",
    );
    const receipts: PackageSize[] = new Array<PackageSize>(
        packageScenes.length,
    );
    const packageDemoEntry = join(moduleDirectory, "package-demo.js");
    await runConcurrently(
        packageScenes.map((scene, index) => ({ scene, index })),
        Math.max(1, Math.min(workers, 4, packageScenes.length)),
        ({ scene }) => scene.id,
        async ({ scene, index }) => {
            const arm = plan.scenes.find(
                (candidate) =>
                    candidate.id === scene.id &&
                    candidate.macArchitecture === "arm64",
            );
            console.log(`package ${scene.id}: running`);
            let exit = 1;
            const log = join(logs, `package-${scene.id}.log`);
            const receiptPath = join(logs, `package-${scene.id}.receipt.json`);
            const packageArgs = [
                packageDemoEntry,
                "--scene",
                scene.id,
                "--build-directory",
                scene.buildDirectory,
                ...(arm ? ["--arm64-build-directory", arm.buildDirectory] : []),
                "--backend",
                "sdl_gpu",
                "--output",
                output,
                "--receipt",
                receiptPath,
            ];
            try {
                exit = await runLoggedProcess(
                    process.execPath,
                    packageArgs,
                    log,
                    { cwd: root, env: environment },
                );
                if (exit !== 0) {
                    throw new Error(
                        `package ${scene.id} exited ${exit}; see ${log}`,
                    );
                }
                receipts[index] = JSON.parse(
                    readFileSync(receiptPath, "utf8"),
                ) as PackageSize;
            } finally {
                results.push({ stage: "package", id: scene.id, exit, log });
                writeJsonRecord(join(logs, "results.json"), results);
            }
            console.log(`package ${scene.id}: PASS`);
        },
    );
    const report = packageSizeReport(receipts, platform);
    const reportPath = join(output, "SIZE-COMPARISON.md");
    if (existsSync(reportPath)) {
        const previous = join(output, ".replaced", `sizes-${Date.now()}`);
        mkdirSync(previous, { recursive: true });
        renameSync(reportPath, join(previous, "SIZE-COMPARISON.md"));
    }
    writeFileSync(reportPath, report);
    console.log(`${report}\nLogs: ${logs}\nPackages: ${output}`);
}

if (isMainModule(import.meta.url)) {
    main().catch((error: unknown) => {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    });
}
