import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { discoverDevelopmentTools } from "../src/development-tools.js";
import { inventoriedRuntimeFeatures } from "../src/feature-activation.js";
import {
    copyPackageNotices,
    linkedPorts,
    noticeName,
    packageNotices,
    type NoticeRequest,
} from "../src/package-notices.js";
import { cppSection } from "./native-fixture.js";

const tools = discoverDevelopmentTools();

/** The dependencies native/dependency-features.cmake selects for each scene of `scenes`. */
function selectedDependencies(
    cmake: string,
    root: string,
    scenes: readonly (readonly string[])[],
): string[][] {
    const native = resolve("native").replaceAll("\\", "/");
    const output = join(root, "selected.txt").replaceAll("\\", "/");
    const script = join(root, "select.cmake");
    writeFileSync(
        script,
        [
            "cmake_minimum_required(VERSION 3.24)",
            `set(BBLITE_NATIVE_ROOT "${native}")`,
            "set(BBLITE_MINSIZE ON)",
            "set(BBLITE_SDL_TRIMMED ON)",
            'set(BBLITE_IMAGE_CODECS "")',
            `file(WRITE "${output}" "")`,
            ...scenes.flatMap((features) => [
                `set(BBLITE_RUNTIME_FEATURES "${features.join(";")}")`,
                `include("${native}/dependency-features.cmake")`,
                `file(APPEND "${output}" "=\${BBLITE_DEPENDENCIES}\\n")`,
            ]),
            "",
        ].join("\n"),
    );
    const result = spawnSync(cmake, ["-P", script], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return readFileSync(output, "utf8")
        .trimEnd()
        .split(/\r?\n/)
        .map((line) => line.slice(1).split(";").filter(Boolean));
}

test(
    "the dependencies every runtime feature selects are the ones its package owes notices for",
    { skip: !tools.cmake },
    (t) => {
        mkdirSync("artifacts", { recursive: true });
        const root = mkdtempSync(resolve("artifacts", "notice-features-"));
        t.after(() => rmSync(root, { recursive: true, force: true }));
        const selected = selectedDependencies(tools.cmake!, root, [
            ...inventoriedRuntimeFeatures.map((feature) => [feature]),
            ["ui:rml", "ui:inline-svg"],
        ]);
        assert.equal(selected.length, inventoriedRuntimeFeatures.length + 1);
        const json = ["nlohmann-json", "yyjson"];
        const expected = new Map<string, readonly string[]>([
            ["data:json", json],
            ["environment:env", json],
            ["export:gltf", json],
            ["loader:babylon", json],
            ["loader:gltf", json],
            ["loader:gltf-runtime", json],
            ["data:locale", ["icu"]],
            ["navigation:crowd", ["recastnavigation"]],
            ["navigation:recast", ["recastnavigation"]],
            ["navigation:tile-cache", ["recastnavigation"]],
            ["physics:world", ["bullet3"]],
            ["platform:compression", ["zlib", "libdeflate"]],
            ["platform:http", ["curl"]],
            ["platform:meshopt", ["meshoptimizer"]],
            ["storage:indexeddb", ["sqlite3"]],
            ["text:layout", ["harfbuzz"]],
            ["ui:rml", ["freetype"]],
        ]);
        for (const [index, feature] of inventoriedRuntimeFeatures.entries())
            assert.deepEqual(
                linkedPorts("linux", selected[index]!),
                expected.get(feature) ?? [],
                feature,
            );
        assert.deepEqual(linkedPorts("linux", selected.at(-1)!), [
            "freetype",
            "lunasvg",
        ]);
    },
);

test("linked ports follow the platform expressions of the vcpkg manifest", () => {
    // Windows supplies ICU and WinHTTP itself.
    assert.deepEqual(linkedPorts("windows", ["http", "locale", "sdl"]), [
        "sdl3",
    ]);
    assert.deepEqual(linkedPorts("macos", []), ["boost-charconv"]);
    assert.deepEqual(linkedPorts("android", ["sdl", "ui"]), [
        "sdl3",
        "boost-charconv",
        "freetype",
    ]);
    assert.throws(
        () => linkedPorts("windows", ["unknown"]),
        /'unknown', which is no feature of native\/vcpkg\.json/,
    );
    assert.equal(noticeName("freetype"), "FreeType.txt");
    assert.equal(noticeName("zlib"), "zlib.txt");
    // PAL font/control compatibility code retains its upstream notices.
    for (const notice of ["Skia", "Chromium"])
        assert.match(
            readFileSync(`native/notices/${notice}.txt`, "utf8"),
            /Redistribution and use/,
        );
});

test("package notices copy the artifacts' own notices and every transitive vcpkg port", (t) => {
    mkdirSync("artifacts", { recursive: true });
    const root = mkdtempSync(resolve("artifacts", "package-notices-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const write = (path: string, content: string): void => {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), content);
    };
    const triplet = "x64-windows-static";
    const installed = join(root, "installed");
    // vcpkg's record of what each port installed.
    const installs = (port: string, files: string[]): void =>
        write(
            `installed/vcpkg/info/${port}_1.0_${triplet}.list`,
            [`${triplet}/`, `${triplet}/share/`, ...files, ""].join("\n"),
        );
    for (const port of [
        "sdl3-image",
        "libpng",
        "zlib",
        "libjpeg-turbo",
        "freetype",
        "nlohmann-json",
        "yyjson",
        "brotli",
    ]) {
        write(
            `installed/${triplet}/share/${port}/copyright`,
            `${port} licence`,
        );
        installs(port, [
            `${triplet}/lib/${port}.lib`,
            `${triplet}/share/${port}/copyright`,
        ]);
    }
    // A port that installs only share/ files (CMake helpers, metadata) links
    // nothing and owes no notice; Boost's ports depend on this one.
    installs("boost-uninstall", [
        `${triplet}/share/boost-uninstall/vcpkg_abi_info.txt`,
        `${triplet}/share/boost/vcpkg-cmake-wrapper.cmake`,
    ]);
    const paragraph = (name: string, depends: string, feature?: string) =>
        [
            `Package: ${name}`,
            ...(feature ? [`Feature: ${feature}`] : ["Version: 1.0"]),
            ...(depends ? [`Depends: ${depends}`] : []),
            `Architecture: ${triplet}`,
            "Status: install ok installed",
        ].join("\n");
    write(
        "installed/vcpkg/status",
        [
            paragraph(
                "sdl3-image",
                "sdl3, vcpkg-cmake:x64-windows, vcpkg-cmake-config:x64-windows",
            ),
            paragraph("sdl3-image", "libpng", "png"),
            paragraph("sdl3-image", "libjpeg-turbo", "jpeg"),
            paragraph("libpng", "vcpkg-cmake:x64-windows, zlib"),
            paragraph("zlib", ""),
            paragraph("libjpeg-turbo", ""),
            paragraph("nlohmann-json", ""),
            paragraph("yyjson", ""),
            // A transitive port the table does not name travels under its own name.
            paragraph("freetype", "brotli"),
            paragraph("brotli", "boost-uninstall"),
            paragraph("boost-uninstall", ""),
            "",
        ].join("\n\n"),
    );
    write("sdl/NOTICES.txt", "trimmed SDL notices");
    write("rmlui/RmlUi-LICENSE.txt", "RmlUi licence");
    write("labsound/LabSound-LICENSE.txt", "LabSound licence");
    write("labsound/LabSound-COPYING.txt", "LabSound copying");
    write("labsound/libnyquist-LICENSE.txt", "libnyquist licence");
    write("labsound/libnyquist-COPYING.txt", "libnyquist copying");
    const request = (
        runtime: string[],
        dependencies: string[],
        extra: Record<string, string> = {},
    ): NoticeRequest => ({
        platform: "windows",
        cache: {
            VCPKG_INSTALLED_DIR: installed,
            VCPKG_TARGET_TRIPLET: triplet,
            BBLITE_SDL_DIR: join(root, "sdl"),
            BBLITE_RMLUI_DIR: join(root, "rmlui"),
            BBLITE_LABSOUND_DIR: join(root, "labsound"),
            BBLITE_BACKEND: "SDL_GPU",
            BBLITE_MINSIZE: "ON",
            BBLITE_VISUAL_CAPTURE: "OFF",
            BBLITE_AUDIO_CAPTURE: "OFF",
            BBLITE_DEPENDENCIES: ["png", "jpeg", ...dependencies].join(";"),
            ...extra,
        },
        runtime,
    });
    const notices = packageNotices(
        request(["loader:gltf", "ui:rml", "audio:engine"], ["json", "ui"]),
    );
    assert.deepEqual(
        notices.map((notice) => notice.name),
        [
            "Babylon-Lite.txt",
            "Chromium.txt",
            "FreeType.txt",
            "LabSound-COPYING.txt",
            "LabSound-LICENSE.txt",
            "RmlUi.txt",
            "SDL3.txt",
            "SDL3_image.txt",
            "Skia.txt",
            "brotli.txt",
            "libjpeg-turbo.txt",
            "libpng.txt",
            "nlohmann-json.txt",
            "yyjson.txt",
            "zlib.txt",
        ],
    );
    const licenses = join(root, "licenses");
    copyPackageNotices(notices, licenses);
    assert.equal(
        readFileSync(join(licenses, "SDL3.txt"), "utf8"),
        "trimmed SDL notices",
    );
    assert.equal(readdirSync(licenses).length, notices.length);
    // Decoded audio links libnyquist and owes its notices.
    const decoded = packageNotices(
        request(["audio:engine", "audio:decoded-buffer"], []),
    ).map((notice) => notice.name);
    assert.ok(decoded.includes("libnyquist-LICENSE.txt"));
    assert.ok(decoded.includes("libnyquist-COPYING.txt"));
    // A linked port the install lacks, or a missing artifact notice, refuses.
    assert.throws(
        () => packageNotices(request(["physics:world"], ["physics"])),
        /links vcpkg port 'bullet3', which the install/,
    );
    assert.throws(
        () =>
            packageNotices(
                request(["ui:rml"], ["ui"], {
                    BBLITE_RMLUI_DIR: join(root, "none"),
                }),
            ),
        /Notice RmlUi\.txt not found/,
    );
    assert.throws(
        () => packageNotices(request([], [], { BBLITE_BACKEND: "DAWN" })),
        /records no BBLITE_DAWN_DIR/,
    );
    // A build configured without the record of its dependencies refuses.
    const unrecorded = request([], []);
    const { BBLITE_DEPENDENCIES: _, ...cache } = unrecorded.cache;
    assert.throws(
        () => packageNotices({ ...unrecorded, cache }),
        /records no BBLITE_DEPENDENCIES/,
    );
    // A Dawn build owes its licence; the APK also records its provenance.
    write("dawn/LICENSE.txt", "Dawn licence");
    write("dawn/provenance.json", "{}");
    write("ndk/NOTICE.toolchain", "NDK notices");
    const dawn = {
        BBLITE_BACKEND: "DAWN",
        BBLITE_DAWN_DIR: join(root, "dawn"),
    };
    const desktopDawn = packageNotices(request([], [], dawn)).map(
        (notice) => notice.name,
    );
    assert.ok(desktopDawn.includes("Dawn.txt"));
    assert.equal(desktopDawn.includes("Dawn-provenance.json"), false);
    const android = packageNotices({
        ...request([], [], dawn),
        platform: "android",
        ndk: join(root, "ndk"),
    }).map((notice) => notice.name);
    for (const name of [
        "Dawn.txt",
        "Dawn-provenance.json",
        "NDK-toolchain.txt",
    ])
        assert.ok(android.includes(name), name);
    // A transitive port whose file list is missing refuses, not guesses.
    rmSync(join(installed, "vcpkg", "info", `brotli_1.0_${triplet}.list`));
    assert.throws(
        () => packageNotices(request(["ui:rml"], ["ui"])),
        /vcpkg file list not found for 'brotli'/,
    );
});

test(
    "the trimmed SDL composes the notices of the code it compiles",
    { skip: !tools.powershell },
    (t) => {
        mkdirSync("artifacts", { recursive: true });
        const root = mkdtempSync(resolve("artifacts", "sdl-notices-"));
        t.after(() => rmSync(root, { recursive: true, force: true }));
        const source = join(root, "source");
        const write = (path: string, content: string): void => {
            mkdirSync(dirname(join(source, path)), { recursive: true });
            writeFileSync(join(source, path), content);
        };
        write("LICENSE.txt", "SDL zlib licence\n");
        write("src/hidapi/LICENSE-bsd.txt", "hidapi BSD licence\n");
        const builder = readFileSync("tools/build-sdl-min.ps1", "utf8");
        const composition = cppSection(
            builder,
            "$notices =",
            "\n# Native configuration reads this",
        );
        const run = (gamepad: boolean): string => {
            const output = join(root, gamepad ? "gamepad" : "core");
            mkdirSync(output);
            const script = join(
                root,
                `compose-${gamepad ? "gamepad" : "core"}.ps1`,
            );
            writeFileSync(
                script,
                `$ErrorActionPreference = 'Stop'\nImport-Module '${resolve("tools/bblite-tools.psm1")}' -Force\n$source = '${source}'\n$output = '${output}'\n$sdlVersion = '${(JSON.parse(readFileSync("native/vcpkg-overlay-ports/sdl3/vcpkg.json", "utf8")) as { version: string }).version}'\n$EnableGamepad = $${gamepad}\n${composition}`,
            );
            const result = spawnSync(
                tools.powershell!,
                ["-NoProfile", "-File", script],
                { encoding: "utf8" },
            );
            assert.equal(result.status, 0, result.stdout + result.stderr);
            return readFileSync(join(output, "NOTICES.txt"), "utf8");
        };
        const core = run(false);
        assert.match(core, /SDL zlib licence/);
        // The YUV converters and stb_image are compiled out of the trimmed SDL.
        assert.doesNotMatch(core, /yuv2rgb|stb_image|hidapi/);
        assert.match(run(true), /hidapi BSD licence/);
    },
);
