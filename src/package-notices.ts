/**
 * The third-party notices a release package owes, for every platform: one
 * entry per dependency the build links, as its configure recorded them, read
 * from where the dependency was built -- the trimmed SDL,
 * RmlUi, LabSound and Dawn artifacts carry their own notices, vcpkg ports
 * their `copyright` files. Every vcpkg port the linked ports depend on (the
 * install's `vcpkg/status` graph) is included too, so a transitive library
 * is never left out. The desktop packager calls `packageNotices`; the
 * Android and iOS scripts run the command line below over their build.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { readCacheConfiguration } from "./build-stamp.js";
import { discoverDevelopmentTools } from "./development-tools.js";
import { asObject } from "./json-fields.js";
import { compilerRepositoryRoot } from "./repository-root.js";
import { readShippingProfile } from "./shipping-profile.js";
import { isMainModule, parseFlags } from "./tooling/flags.js";

export type NoticePlatform = "windows" | "linux" | "macos" | "android" | "ios";

const noticePlatforms: readonly NoticePlatform[] = [
    "windows",
    "linux",
    "macos",
    "android",
    "ios",
];

export interface NoticeRequest {
    platform: NoticePlatform;
    /** The build's CMake cache. */
    cache: Readonly<Record<string, string>>;
    /** The generated scene's runtime features. */
    runtime: readonly string[];
    /** Android: the NDK whose libc++_shared.so the package carries. */
    ndk?: string;
}

interface PackageNotice {
    /** The file name under the package's `licenses` directory. */
    name: string;
    source: string;
}

const repositoryRoot = (): string => compilerRepositoryRoot();

/** The notice file of a port whose project has a name of its own; another port's is `<port>.txt`. */
const noticeNames: Readonly<Record<string, string>> = {
    "boost-charconv": "Boost.Charconv.txt",
    freetype: "FreeType.txt",
    harfbuzz: "HarfBuzz.txt",
    icu: "ICU.txt",
    lunasvg: "LunaSVG.txt",
    plutovg: "PlutoVG.txt",
    sdl3: "SDL3.txt",
    "sdl3-image": "SDL3_image.txt",
    sqlite3: "SQLite.txt",
};

export const noticeName = (port: string): string =>
    noticeNames[port] ?? `${port}.txt`;

const vcpkgPlatforms: Readonly<Record<NoticePlatform, string>> = {
    windows: "windows",
    linux: "linux",
    macos: "osx",
    android: "android",
    ios: "ios",
};

/** Whether a `native/vcpkg.json` platform expression (`a`, `!a`, `a | b`, `!a & !b`) selects `platform`. */
function selectsPlatform(
    expression: string,
    platform: NoticePlatform,
): boolean {
    const names = new Set(Object.values(vcpkgPlatforms));
    return expression.split("|").some((alternative) =>
        alternative.split("&").every((term) => {
            const [, not, name] = /^\s*(!?)\s*([a-z0-9]+)\s*$/.exec(term) ?? [];
            if (name === undefined || !names.has(name))
                throw new Error(
                    `native/vcpkg.json platform expression '${expression}' is not one the package notices read.`,
                );
            return (name === vcpkgPlatforms[platform]) !== (not === "!");
        }),
    );
}

/**
 * The vcpkg ports a build links on `platform`: those of `native/vcpkg.json`
 * itself and of its features the build selected
 * (`native/dependency-features.cmake`).
 */
export function linkedPorts(
    platform: NoticePlatform,
    dependencies: readonly string[],
    root = repositoryRoot(),
): string[] {
    const manifest = asObject(
        JSON.parse(readFileSync(join(root, "native", "vcpkg.json"), "utf8")),
    );
    const features = asObject(manifest?.features);
    const ports = new Set<string>();
    const collect = (value: unknown, where: string): void => {
        if (!Array.isArray(value))
            throw new Error(`native/vcpkg.json ${where} has no dependencies.`);
        for (const item of value as readonly unknown[]) {
            const entry = asObject(item);
            const name = entry ? entry.name : item;
            const expression = entry?.platform;
            if (
                typeof name !== "string" ||
                (expression !== undefined && typeof expression !== "string")
            )
                throw new Error(
                    `native/vcpkg.json ${where} has a malformed dependency.`,
                );
            if (
                expression === undefined ||
                selectsPlatform(expression, platform)
            )
                ports.add(name);
        }
    };
    collect(manifest?.dependencies, "root");
    for (const dependency of dependencies) {
        const feature = asObject(features?.[dependency]);
        if (!feature)
            throw new Error(
                `The build links '${dependency}', which is no feature of native/vcpkg.json.`,
            );
        collect(feature.dependencies, `feature '${dependency}'`);
    }
    return [...ports];
}

interface InstalledPort {
    depends: Set<string>;
    /** From the port's own paragraph (a feature paragraph carries none). */
    version?: string;
}

/** The installed ports of `triplet` in a vcpkg install's status database, with their dependencies. */
function installedPorts(
    installed: string,
    triplet: string,
): Map<string, InstalledPort> {
    const statusPath = join(installed, "vcpkg", "status");
    if (!existsSync(statusPath))
        throw new Error(`vcpkg status database not found: ${statusPath}`);
    const ports = new Map<string, InstalledPort>();
    for (const paragraph of readFileSync(statusPath, "utf8").split(
        /\r?\n\r?\n/,
    )) {
        const fields = new Map<string, string>();
        for (const line of paragraph.split(/\r?\n/)) {
            const split = line.indexOf(": ");
            if (split > 0)
                fields.set(line.slice(0, split), line.slice(split + 2).trim());
        }
        const name = fields.get("Package");
        if (
            !name ||
            fields.get("Architecture") !== triplet ||
            fields.get("Status") !== "install ok installed"
        )
            continue;
        const port = ports.get(name) ?? { depends: new Set<string>() };
        const version = fields.get("Version");
        if (version !== undefined) port.version = version;
        for (const dependency of (fields.get("Depends") ?? "").split(",")) {
            const [depName, depTriplet] = dependency
                .trim()
                .replace(/\[[^\]]*\]/, "")
                .split(":");
            // A host tool (another triplet) links nothing into the package.
            if (depName && (depTriplet === undefined || depTriplet === triplet))
                port.depends.add(depName);
        }
        ports.set(name, port);
    }
    return ports;
}

/** Build helpers vcpkg installs for ports, which link no code. */
const buildOnlyPort = (port: string): boolean =>
    port.startsWith("vcpkg-") || port === "pkgconf";

/**
 * Whether the installed `port` holds only files under `share/` -- CMake
 * helpers and vcpkg metadata such as boost-uninstall's, which Boost's ports
 * depend on -- so it compiles and links nothing into the package. Read from
 * the file list vcpkg records for it (`vcpkg/info/<port>_<version>_<triplet>.list`).
 */
function sharesOnly(
    installed: string,
    triplet: string,
    name: string,
    port: InstalledPort,
): boolean {
    if (port.version === undefined)
        throw new Error(
            `vcpkg port '${name}' has no version in ${join(installed, "vcpkg", "status")}.`,
        );
    const list = join(
        installed,
        "vcpkg",
        "info",
        `${name}_${port.version}_${triplet}.list`,
    );
    if (!existsSync(list))
        throw new Error(`vcpkg file list not found for '${name}': ${list}`);
    return readFileSync(list, "utf8")
        .split(/\r?\n/)
        .filter((file) => file !== "" && !file.endsWith("/"))
        .every((file) => file.startsWith(`${triplet}/share/`));
}

/** The notices the package of `request`'s build owes, in a stable order. */
export function packageNotices(
    request: NoticeRequest,
    root = repositoryRoot(),
): PackageNotice[] {
    const cache = (name: string): string => request.cache[name] ?? "";
    const has = (feature: string): boolean => request.runtime.includes(feature);
    const required = (name: string, why: string): string => {
        const value = cache(name);
        if (!value)
            throw new Error(`${why}, but the build records no ${name}.`);
        return value;
    };
    const installed = required(
        "VCPKG_INSTALLED_DIR",
        "Package notices come from the build's vcpkg install",
    );
    const triplet = required(
        "VCPKG_TARGET_TRIPLET",
        "Package notices come from the build's vcpkg install",
    );
    const share = join(installed, triplet, "share");
    const notices = new Map<string, string>();
    const add = (name: string, source: string): void => {
        const previous = notices.get(name);
        if (previous !== undefined && resolve(previous) !== resolve(source))
            throw new Error(
                `Two notices claim ${name}: ${previous} and ${source}.`,
            );
        notices.set(name, source);
    };

    notices.set(
        "Babylon-Lite.txt",
        join(root, "node_modules", "@babylonjs", "lite", "LICENSE"),
    );
    const sdl = cache("BBLITE_SDL_DIR");
    // A trimmed SDL carries the notices of exactly the code it compiles
    // (tools/build-sdl-min.ps1); vcpkg's sdl3 notice covers its own build.
    if (sdl) add("SDL3.txt", join(sdl, "NOTICES.txt"));
    const selected = request.cache.BBLITE_DEPENDENCIES;
    if (selected === undefined)
        throw new Error(
            "The build records no BBLITE_DEPENDENCIES; configure it again.",
        );
    const named = new Set(
        linkedPorts(
            request.platform,
            selected === "" ? [] : selected.split(";"),
            root,
        ),
    );
    for (const port of named)
        add(noticeName(port), join(share, port, "copyright"));
    // What the linked ports themselves depend on, transitively.
    const ports = installedPorts(installed, triplet);
    const pending = [...named];
    const reached = new Map<string, InstalledPort>();
    while (pending.length > 0) {
        const port = pending.pop()!;
        if (reached.has(port)) continue;
        const entry = ports.get(port);
        if (!entry)
            throw new Error(
                `The package links vcpkg port '${port}', which the install at ${installed} (${triplet}) does not hold.`,
            );
        reached.set(port, entry);
        for (const dependency of entry.depends) {
            if (buildOnlyPort(dependency)) continue;
            // The trimmed SDL replaces vcpkg's at link time.
            if (dependency === "sdl3" && sdl) continue;
            pending.push(dependency);
        }
    }
    const byName = [...reached].sort(([left], [right]) =>
        left < right ? -1 : 1,
    );
    for (const [port, entry] of byName) {
        if (!named.has(port) && !sharesOnly(installed, triplet, port, entry))
            add(noticeName(port), join(share, port, "copyright"));
    }

    if (has("ui:rml")) {
        // RmlUi arrives as the pinned artifact (tools/build-rmlui.ps1), not
        // vcpkg; its license travels inside the install the configure recorded.
        add(
            "RmlUi.txt",
            join(
                required("BBLITE_RMLUI_DIR", "The scene reaches ui:rml"),
                "RmlUi-LICENSE.txt",
            ),
        );
        // PAL font/control compatibility code retains its upstream notices.
        for (const notice of ["Skia", "Chromium"])
            add(
                `${notice}.txt`,
                join(root, "native", "notices", `${notice}.txt`),
            );
    }
    if (has("audio:engine")) {
        const labSound = required(
            "BBLITE_LABSOUND_DIR",
            "The scene reaches audio:engine",
        );
        const files = ["LabSound-LICENSE.txt", "LabSound-COPYING.txt"];
        // libnyquist links for capture or decoded audio (native/CMakeLists.txt).
        if (
            cache("BBLITE_AUDIO_CAPTURE") === "ON" ||
            has("audio:decoded-buffer")
        )
            files.push("libnyquist-LICENSE.txt", "libnyquist-COPYING.txt");
        for (const file of files) add(file, join(labSound, file));
    }
    const backend = cache("BBLITE_BACKEND");
    const dawn =
        backend === "DAWN" || backend === "BOTH"
            ? required("BBLITE_DAWN_DIR", `The build compiles ${backend}`)
            : undefined;
    if (dawn !== undefined) add("Dawn.txt", join(dawn, "LICENSE.txt"));
    if (request.platform === "android") {
        if (!request.ndk)
            throw new Error("Android notices need the NDK the package links.");
        add("NDK-toolchain.txt", join(request.ndk, "NOTICE.toolchain"));
        // The APK also records the Dawn build's source revision and patches.
        if (dawn !== undefined)
            add("Dawn-provenance.json", join(dawn, "provenance.json"));
        if (has("ui:rml"))
            add(
                "NotoSansSymbols2.txt",
                join(root, "native", "android", "fonts", "OFL.txt"),
            );
    }
    const result = [...notices.entries()]
        .map(([name, source]) => ({ name, source }))
        .sort((left, right) =>
            left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
        );
    for (const notice of result) {
        if (!existsSync(notice.source))
            throw new Error(
                `Notice ${notice.name} not found: ${notice.source}. Rebuild the dependency that provides it.`,
            );
    }
    return result;
}

/** Copies `notices` into `directory`. */
export function copyPackageNotices(
    notices: readonly PackageNotice[],
    directory: string,
): void {
    mkdirSync(directory, { recursive: true });
    for (const notice of notices)
        copyFileSync(notice.source, join(directory, notice.name));
}

/**
 * `node dist/src/package-notices.js --build-directory <dir> --platform <p>
 * --output <licenses> [--ndk <ndk>] [--cmake <cmake>]`: the notices of that
 * build, copied into the licenses directory.
 */
function main(): void {
    const parsed = parseFlags(
        process.argv.slice(2),
        {
            value: [
                "--build-directory",
                "--platform",
                "--output",
                "--ndk",
                "--cmake",
            ],
        },
        "package-notices",
    );
    const buildDirectory = parsed.values.get("--build-directory");
    const platform = noticePlatforms.find(
        (candidate) => candidate === parsed.values.get("--platform"),
    );
    const output = parsed.values.get("--output");
    if (!buildDirectory || !platform || !output)
        throw new Error(
            `package-notices: --build-directory <dir> --platform ${noticePlatforms.join("|")} --output <licenses> [--ndk <ndk>] [--cmake <cmake>]`,
        );
    const cache = readCacheConfiguration(buildDirectory);
    if (!cache)
        throw new Error(
            `No CMake cache in ${buildDirectory}; configure it first.`,
        );
    const cmake =
        parsed.values.get("--cmake") ?? discoverDevelopmentTools().cmake;
    if (!cmake)
        throw new Error("Package notices need CMake; run npm run doctor.");
    const generated = cache.BBLITE_GENERATED_DIR;
    if (!generated)
        throw new Error(`${buildDirectory} records no BBLITE_GENERATED_DIR.`);
    const profile = readShippingProfile(cmake, generated);
    const ndk = parsed.values.get("--ndk");
    const notices = packageNotices({
        platform,
        cache,
        runtime: profile.runtime,
        ...(ndk !== undefined ? { ndk } : {}),
    });
    copyPackageNotices(notices, output);
    console.log(
        `Package notices: ${notices.map((notice) => notice.name).join(", ")}`,
    );
}

if (isMainModule(import.meta.url)) {
    try {
        main();
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
}
