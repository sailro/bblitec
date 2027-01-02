import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
    mkdirSync,
    mkdtempSync,
    rmSync,
    utimesSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
    buildStampHeader,
    buildStampHeaderPath,
    comparePayload,
    computeBuildStamp,
    deployedPayloads,
    executableDeployedShaderSuffixes,
    generatorWouldReconfigure,
    incompatibleCacheEntries,
    payloadOrphans,
    readCacheConfiguration,
    readCacheSnapshot,
    sameCachePath,
    parseNinjaRerunDependencies,
} from "../src/build-stamp.js";
import { cmakePath } from "./cmake-script.js";

function scratchRepository(): string {
    const root = mkdtempSync(join(tmpdir(), "bblitec-stamp-"));
    mkdirSync(resolve(root, "native/src"), { recursive: true });
    mkdirSync(resolve(root, "native/include/bblite"), {
        recursive: true,
    });
    writeFileSync(resolve(root, "native/CMakeLists.txt"), "project(bblite)\n");
    writeFileSync(
        resolve(root, "native/src/pal.cpp"),
        "int pal() { return 0; }\n",
    );
    writeFileSync(
        resolve(root, "native/include/bblite/runtime.hpp"),
        "#pragma once\n",
    );
    mkdirSync(resolve(root, "generated/scene/upstream/src"), {
        recursive: true,
    });
    mkdirSync(resolve(root, "generated/scene/upstream/shaders"), {
        recursive: true,
    });
    writeFileSync(
        resolve(root, "generated/scene/main.cpp"),
        "int main() { return 0; }\n",
    );
    writeFileSync(
        resolve(root, "generated/scene/features.cmake"),
        "set(BBLITE_FEATURES core)\n",
    );
    writeFileSync(
        resolve(root, "generated/scene/upstream/src/engine.cpp"),
        "void engine() {}\n",
    );
    return root;
}

test("digests the compiled inputs of a generated scene", (t) => {
    const root = scratchRepository();
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const generated = resolve(root, "generated/scene");

    const first = computeBuildStamp(generated, root);
    assert.match(first.stamp, /^[0-9a-f]{64}$/);
    assert.deepEqual(
        computeBuildStamp(generated, root).stamp,
        first.stamp,
        "the same tree digests identically",
    );

    // Both halves of the compiled input set move the stamp.
    writeFileSync(
        resolve(generated, "upstream/src/engine.cpp"),
        "void engine() { return; }\n",
    );
    const afterGenerated = computeBuildStamp(generated, root);
    assert.notEqual(afterGenerated.stamp, first.stamp);

    writeFileSync(
        resolve(root, "native/src/pal.cpp"),
        "int pal() { return 1; }\n",
    );
    assert.notEqual(
        computeBuildStamp(generated, root).stamp,
        afterGenerated.stamp,
    );
});

test("a same-size native edit inside one file-system clock tick moves the stamp", (t) => {
    const root = scratchRepository();
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const generated = resolve(root, "generated/scene");
    const source = resolve(root, "native/src/pal.cpp");
    const tick = new Date();
    utimesSync(source, tick, tick);
    const first = computeBuildStamp(generated, root).stamp;
    // The second write keeps the size and, as within one clock tick, the mtime.
    writeFileSync(source, "int pal() { return 1; }\n");
    utimesSync(source, tick, tick);
    assert.notEqual(computeBuildStamp(generated, root).stamp, first);
});

test("native patch series and overlay changes invalidate the embedded stamp", (t) => {
    const root = scratchRepository();
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const generated = resolve(root, "generated/scene");
    const stamp = () => computeBuildStamp(generated, root).stamp;
    const initial = stamp();
    for (const [directory, name] of [
        ["patches", "manifest.json"],
        ["patches/layout", "0001-flex.patch"],
        ["vcpkg-overlay-ports/sample", "fix.diff"],
    ] as const) {
        const folder = resolve(root, "native", directory);
        mkdirSync(folder, { recursive: true });
        const path = resolve(folder, name);
        const tick = new Date();
        writeFileSync(path, "first");
        utimesSync(path, tick, tick);
        const added = stamp();
        assert.notEqual(added, initial, name);
        writeFileSync(path, "other");
        utimesSync(path, tick, tick);
        assert.notEqual(stamp(), added, name);
        rmSync(path);
        assert.equal(stamp(), initial, name);
    }
});

test("application units and their shared headers participate in build identity", (t) => {
    const root = scratchRepository();
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const generated = resolve(root, "generated/scene");
    mkdirSync(resolve(generated, "sources"));
    for (const file of ["sources/helper.cpp", "sources/application.hpp"]) {
        const before = computeBuildStamp(generated, root).stamp;
        writeFileSync(resolve(generated, file), "// application input\n");
        assert.notEqual(computeBuildStamp(generated, root).stamp, before);
    }
});

test("identifies sticky CMake cache changes that require a fresh tree", () => {
    const cache = {
        CMAKE_GENERATOR: "Ninja",
        CMAKE_CXX_COMPILER: "C:/VS/cl.exe",
        CMAKE_MAKE_PROGRAM: "C:/VS/ninja.exe",
    };
    const requested = [
        "-G",
        "Ninja",
        "-DCMAKE_CXX_COMPILER=C:/VS/clang-cl.exe",
        "-DCMAKE_MAKE_PROGRAM=C:/VS/ninja.exe",
        "-DCMAKE_TOOLCHAIN_FILE=C:/vcpkg/vcpkg.cmake",
        "-DVCPKG_INSTALLED_DIR=C:/repo/artifacts/vcpkg",
    ];
    assert.deepEqual(
        incompatibleCacheEntries(cache, requested).map((entry) => entry.name),
        ["CMAKE_CXX_COMPILER", "CMAKE_TOOLCHAIN_FILE", "VCPKG_INSTALLED_DIR"],
        "adding a missing toolchain is incompatible just like changing compilers",
    );
    assert.deepEqual(
        incompatibleCacheEntries(
            {
                ...cache,
                CMAKE_CXX_COMPILER: "C:/VS/clang-cl.exe",
                CMAKE_TOOLCHAIN_FILE: "C:/vcpkg/vcpkg.cmake",
                VCPKG_INSTALLED_DIR: "C:/repo/artifacts/vcpkg",
            },
            requested,
        ),
        [],
    );
});

test("cache paths follow the host's case and separator rules", () => {
    const windows = process.platform === "win32";
    assert.equal(sameCachePath("tools/Clang", "tools/clang"), windows);
    assert.equal(sameCachePath("tools\\clang", "tools/clang"), windows);
    assert.equal(sameCachePath("tools/../tools/clang", "tools/clang"), true);
    assert.deepEqual(
        incompatibleCacheEntries(
            { CMAKE_CXX_COMPILER: resolve("tools/Clang") },
            [`-DCMAKE_CXX_COMPILER=${resolve("tools/clang")}`],
        ).map((entry) => entry.name),
        windows ? [] : ["CMAKE_CXX_COMPILER"],
    );
});

test("an existing tool matches its short DOS spelling", (t) => {
    const root = mkdtempSync(join(tmpdir(), "bblitec-short-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const directory = resolve(root, "Long Tool Directory Name");
    mkdirSync(directory);
    const tool = resolve(directory, "ninja.exe");
    writeFileSync(tool, "");
    if (process.platform !== "win32") {
        assert.equal(sameCachePath(tool, tool), true);
        return;
    }
    // cmd's %~s modifier prints the 8.3 spelling CMake writes back into
    // CMAKE_MAKE_PROGRAM; volumes without 8.3 names return the long path.
    const listing = spawnSync(
        "cmd",
        ["/d", "/s", "/c", `"for %I in ("${tool}") do @echo %~sI"`],
        { encoding: "utf8", windowsVerbatimArguments: true },
    );
    assert.equal(listing.status, 0, listing.stderr);
    const short = listing.stdout.trim();
    assert.equal(sameCachePath(short, tool), true);
    assert.deepEqual(
        incompatibleCacheEntries({ CMAKE_MAKE_PROGRAM: short }, [
            `-DCMAKE_MAKE_PROGRAM=${tool}`,
        ]),
        [],
    );
});

test("keeps the stamp independent of the payload and of itself", (t) => {
    const root = scratchRepository();
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const generated = resolve(root, "generated/scene");
    const before = computeBuildStamp(generated, root).stamp;

    // Shaders and assets are deployed rather than compiled, and the stamp
    // header is derived from the digest, so none of them may feed it.
    writeFileSync(
        resolve(generated, "upstream/shaders/pbr.frag.native.wgsl"),
        "@fragment fn mainFragment() {}\n",
    );
    mkdirSync(resolve(generated, "assets"), { recursive: true });
    writeFileSync(resolve(generated, "assets/model.glb"), "glTF");
    mkdirSync(resolve(generated, "upstream/include/bblite/upstream"), {
        recursive: true,
    });
    writeFileSync(
        resolve(generated, buildStampHeaderPath),
        buildStampHeader(before),
    );
    assert.equal(computeBuildStamp(generated, root).stamp, before);
});

test("compares a deployed payload against its generated source", (t) => {
    const root = mkdtempSync(join(tmpdir(), "bblitec-payload-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const source = resolve(root, "generated/upstream/shaders");
    const deployed = resolve(root, "build/shaders");
    mkdirSync(source, { recursive: true });
    mkdirSync(deployed, { recursive: true });
    const payload = { source, deployed, deploys: () => true };
    writeFileSync(resolve(source, "pbr.frag.dxil"), "DXBC-1");
    writeFileSync(resolve(deployed, "pbr.frag.dxil"), "DXBC-1");
    assert.deepEqual(comparePayload(payload), []);

    // The build's own marker files are not payload.
    writeFileSync(resolve(deployed, ".snapshot-stamp"), "");
    assert.deepEqual(comparePayload(payload), []);

    writeFileSync(resolve(deployed, "pbr.frag.dxil"), "DXBC-2");
    assert.deepEqual(comparePayload(payload), [
        { path: "pbr.frag.dxil", reason: "changed" },
    ]);

    rmSync(resolve(deployed, "pbr.frag.dxil"));
    assert.deepEqual(comparePayload(payload), [
        { path: "pbr.frag.dxil", reason: "missing" },
    ]);

    writeFileSync(resolve(source, "pbr.frag.dxil"), "DXBC-1");
    writeFileSync(resolve(deployed, "pbr.frag.dxil"), "DXBC-1");
    writeFileSync(resolve(deployed, "orphan.dxil"), "DXBC-0");
    assert.deepEqual(comparePayload(payload), [
        { path: "orphan.dxil", reason: "unexpected" },
    ]);
    assert.deepEqual(payloadOrphans(payload), ["orphan.dxil"]);
});

test("losing the entire source payload reports leftovers without authorizing deletion", (t) => {
    const root = mkdtempSync(join(tmpdir(), "bblitec-payload-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const source = join(root, "generated/assets");
    const deployed = join(root, "build/assets");
    const payload = { source, deployed, deploys: () => true };
    assert.deepEqual(comparePayload(payload), []);
    assert.deepEqual(payloadOrphans(payload), []);
    for (const directory of [source, deployed]) {
        mkdirSync(directory, { recursive: true });
        writeFileSync(join(directory, "model.glb"), "model");
    }
    assert.deepEqual(comparePayload(payload), []);
    rmSync(source, { recursive: true });
    writeFileSync(join(deployed, "user.txt"), "not a generated asset");
    assert.deepEqual(comparePayload(payload), [
        { path: "model.glb", reason: "unexpected" },
        { path: "user.txt", reason: "unexpected" },
    ]);
    assert.throws(() => payloadOrphans(payload), /Refusing to prune/);
    assert.deepEqual(payloadOrphans(payload, [".deployment-stamp"]), []);
    assert.throws(
        () => payloadOrphans(payload, [".deployment-stamp", "user.txt"]),
        /source|is absent/,
    );
});

test("deploys the shader files the build's CMake cache records", (t) => {
    const root = mkdtempSync(join(tmpdir(), "bblitec-payload-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const generated = resolve(root, "generated");
    const build = resolve(root, "build");
    const source = resolve(generated, "upstream/shaders");
    mkdirSync(source, { recursive: true });
    mkdirSync(resolve(build, "shaders"), { recursive: true });
    const shaderPayload = () => {
        const shaders = deployedPayloads(build, generated).find(
            (payload) => payload.label === "shaders",
        );
        assert.ok(shaders);
        return shaders;
    };
    // A tree without shaders configures no suffix list and needs none.
    assert.deepEqual(comparePayload(shaderPayload()), []);
    for (const name of [
        "pbr.frag.native.wgsl",
        "pbr.frag.dxil",
        "pbr.frag.slots",
        "pbr.frag.hlsl",
        "composition.json",
    ]) {
        writeFileSync(resolve(source, name), name);
    }
    assert.throws(
        () => comparePayload(shaderPayload()),
        /No CMake cache with BBLITE_DEPLOYED_SHADER_SUFFIXES/,
    );
    writeFileSync(
        resolve(build, "CMakeCache.txt"),
        "BBLITE_BACKEND:STRING=DAWN\nBBLITE_DEPLOYED_SHADER_SUFFIXES:INTERNAL=\n",
    );
    assert.throws(
        () => comparePayload(shaderPayload()),
        /records no BBLITE_DEPLOYED_SHADER_SUFFIXES/,
    );
    writeFileSync(
        resolve(build, "CMakeCache.txt"),
        "BBLITE_BACKEND:STRING=DAWN\nBBLITE_DEPLOYED_SHADER_SUFFIXES:INTERNAL=.native.wgsl;.slots\n",
    );
    writeFileSync(
        resolve(build, "shaders/pbr.frag.native.wgsl"),
        "pbr.frag.native.wgsl",
    );
    assert.notDeepEqual(comparePayload(shaderPayload()), []);
    writeFileSync(resolve(build, "shaders/pbr.frag.slots"), "pbr.frag.slots");
    assert.deepEqual(comparePayload(shaderPayload()), []);
    // Staged bundles retain the originating build's deployment contract.
    const bundle = resolve(root, "staged/app");
    mkdirSync(resolve(bundle, "shaders"), { recursive: true });
    for (const name of ["pbr.frag.native.wgsl", "pbr.frag.slots"])
        writeFileSync(resolve(bundle, "shaders", name), name);
    const staged = deployedPayloads(bundle, generated, build)[0]!;
    assert.deepEqual(comparePayload(staged), []);
    const snapshot = readCacheSnapshot(build)!;
    writeFileSync(resolve(bundle, "shaders/pbr.frag.slots"), "stale");
    assert.deepEqual(comparePayload(staged), [
        { path: "pbr.frag.slots", reason: "changed" },
    ]);
    // An SDL_GPU binary left beside a Dawn-only executable is an orphan.
    writeFileSync(resolve(build, "shaders/pbr.frag.dxil"), "pbr.frag.dxil");
    assert.deepEqual(payloadOrphans(shaderPayload()), ["pbr.frag.dxil"]);

    // A multi-configuration generator keeps the cache one level up.
    writeFileSync(
        resolve(build, "CMakeCache.txt"),
        "BBLITE_DEPLOYED_SHADER_SUFFIXES:INTERNAL=.dxil;.slots;.native.wgsl\n",
    );
    const release = resolve(build, "Release");
    mkdirSync(release);
    assert.notEqual(readCacheSnapshot(build)!.digest, snapshot.digest);
    const preflight = deployedPayloads(
        build,
        generated,
        build,
        snapshot.configuration,
    )[0]!;
    assert.equal(preflight.deploys("pbr.frag.dxil"), false);
    assert.deepEqual(executableDeployedShaderSuffixes(release), [
        ".dxil",
        ".slots",
        ".native.wgsl",
    ]);
});

test("reads the cache values that shape a build directory", (t) => {
    const root = mkdtempSync(join(tmpdir(), "bblitec-cache-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    assert.equal(readCacheConfiguration(root), undefined);
    writeFileSync(
        resolve(root, "CMakeCache.txt"),
        [
            "# comment",
            "BBLITE_BACKEND:STRING=BOTH",
            "CMAKE_GENERATOR:INTERNAL=Ninja",
            "BBLITE_GENERATED_DIR:PATH=C:/Dev/generated/scene1",
            "",
        ].join("\n"),
    );
    const cache = readCacheConfiguration(root);
    assert.equal(cache?.BBLITE_BACKEND, "BOTH");
    assert.equal(cache?.CMAKE_GENERATOR, "Ninja");
    assert.equal(cache?.BBLITE_GENERATED_DIR, "C:/Dev/generated/scene1");
});

test("uses CMake's generation marker rather than the cache mtime", (t) => {
    const root = scratchRepository();
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const build = resolve(root, "native/build-scene-release");
    const generated = resolve(root, "generated/scene");
    const marker = resolve(build, "CMakeFiles/cmake.check_cache");
    const cache = resolve(build, "CMakeCache.txt");
    mkdirSync(resolve(build, "CMakeFiles"), { recursive: true });
    writeFileSync(resolve(root, "native/vcpkg.json"), "{}\n");
    writeFileSync(cache, "BBLITE_BACKEND:STRING=BOTH\n");
    writeFileSync(marker, "# generated by CMake\n");
    writeFileSync(resolve(build, "build.ninja"), "");

    const old = new Date("2025-01-01T00:00:00Z");
    const configured = new Date("2025-01-01T00:00:10Z");
    const changed = new Date("2025-01-01T00:00:20Z");
    utimesSync(cache, old, old);
    utimesSync(resolve(root, "native/CMakeLists.txt"), old, old);
    utimesSync(resolve(root, "native/vcpkg.json"), old, old);
    utimesSync(resolve(generated, "features.cmake"), old, old);
    utimesSync(marker, configured, configured);

    assert.equal(
        generatorWouldReconfigure(build, generated, root),
        false,
        "an unchanged cache mtime does not erase a successful configure",
    );
    rmSync(resolve(build, "build.ninja"));
    assert.equal(
        generatorWouldReconfigure(build, generated, root),
        true,
        "a configure that failed wrote its marker but no build.ninja",
    );
    writeFileSync(resolve(build, "build.ninja"), "");
    assert.equal(generatorWouldReconfigure(build, generated, root), false);
    utimesSync(resolve(generated, "features.cmake"), changed, changed);
    assert.equal(generatorWouldReconfigure(build, generated, root), true);
    rmSync(marker);
    assert.equal(generatorWouldReconfigure(build, generated, root), true);
});

test("the reconfigure dependencies are read off build.ninja", () => {
    const ninja = [
        "build build.ninja: RERUN_CMAKE C$:/repo/native/CMakeLists.txt $",
        "  C$:/repo/native/backend-sources.cmake C$:/with$ space/features.cmake",
        "  pool = console",
    ].join("\n");
    assert.deepEqual(parseNinjaRerunDependencies(ninja), [
        "C:/repo/native/CMakeLists.txt",
        "C:/repo/native/backend-sources.cmake",
        "C:/with space/features.cmake",
    ]);
});

test("a missing ccache, a missing cache entry, a newer dependency or a newer generated source reconfigures", (t) => {
    const root = mkdtempSync(join(tmpdir(), "bblite-reconfig-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const buildDir = join(root, "build");
    const genDir = join(root, "generated");
    const cacheDir = join(root, "cache");
    const nativeDir = join(root, "native");
    mkdirSync(join(buildDir, "CMakeFiles"), { recursive: true });
    mkdirSync(join(genDir, "upstream/src"), { recursive: true });
    mkdirSync(join(cacheDir, "sources"), { recursive: true });
    mkdirSync(join(nativeDir, "patches"), { recursive: true });

    const ccacheBin = join(root, "ccache.exe");
    const cachedUnit = join(cacheDir, "sources", "mod-0123456789abcdef.cpp");
    const genCpp = join(genDir, "upstream/src/mod.cpp");
    const rerunDep = join(nativeDir, "extra.cmake");
    const checkCache = join(buildDir, "CMakeFiles", "cmake.check_cache");
    writeFileSync(ccacheBin, "stub");
    writeFileSync(cachedUnit, "int x;\n");
    writeFileSync(genCpp, "int x;\n");
    writeFileSync(rerunDep, "# dep\n");
    writeFileSync(join(nativeDir, "CMakeLists.txt"), "project(x)\n");
    writeFileSync(join(nativeDir, "patches/manifest.json"), "{}\n");
    writeFileSync(checkCache, "# marker\n");

    const buildNinja = join(buildDir, "build.ninja");
    writeFileSync(
        join(buildDir, "CMakeCache.txt"),
        [
            "BBLITE_NATIVE_CACHE:BOOL=ON",
            `BBLITE_NATIVE_CACHE_DIR:PATH=${cmakePath(cacheDir)}`,
            `BBLITE_CCACHE:FILEPATH=${cmakePath(ccacheBin)}`,
        ].join("\n") + "\n",
    );
    const ninjaEsc = (p: string): string => cmakePath(p).replace(":", "$:");
    writeFileSync(
        buildNinja,
        [
            `build build.ninja: RERUN_CMAKE ${ninjaEsc(rerunDep)}`,
            `build mod.obj: CXX ${ninjaEsc(cachedUnit)}`,
        ].join("\n") + "\n",
    );

    // Push all inputs into the past relative to cmake.check_cache.
    const past = new Date(Date.now() - 60_000);
    for (const file of [
        ccacheBin,
        cachedUnit,
        genCpp,
        rerunDep,
        join(nativeDir, "CMakeLists.txt"),
        join(nativeDir, "patches/manifest.json"),
    ])
        utimesSync(file, past, past);
    const future = new Date(Date.now() + 5_000);
    utimesSync(checkCache, future, future);
    utimesSync(buildNinja, future, future);

    // Baseline: nothing triggers reconfigure.
    assert.equal(generatorWouldReconfigure(buildDir, genDir, root), false);

    // 1. Newer generated .cpp under native cache triggers reconfigure.
    const newer = new Date(Date.now() + 20_000);
    utimesSync(genCpp, newer, newer);
    assert.equal(generatorWouldReconfigure(buildDir, genDir, root), true);
    utimesSync(genCpp, past, past);
    assert.equal(generatorWouldReconfigure(buildDir, genDir, root), false);

    // 2. Newer RERUN_CMAKE dependency triggers reconfigure.
    utimesSync(rerunDep, newer, newer);
    assert.equal(generatorWouldReconfigure(buildDir, genDir, root), true);
    utimesSync(rerunDep, past, past);
    assert.equal(generatorWouldReconfigure(buildDir, genDir, root), false);

    // 3. Missing referenced cache entry in build.ninja triggers reconfigure.
    rmSync(cachedUnit);
    assert.equal(generatorWouldReconfigure(buildDir, genDir, root), true);
    writeFileSync(cachedUnit, "int x;\n");
    utimesSync(cachedUnit, past, past);
    assert.equal(generatorWouldReconfigure(buildDir, genDir, root), false);

    // A cached copy also has to move when a source is rewritten with an old mtime.
    const configured = new Date(Date.now() - 10_000);
    utimesSync(checkCache, configured, configured);
    writeFileSync(genCpp, "int y;\n");
    utimesSync(genCpp, past, past);
    assert.equal(generatorWouldReconfigure(buildDir, genDir, root), true);
    utimesSync(checkCache, future, future);
    assert.equal(generatorWouldReconfigure(buildDir, genDir, root), false);

    // 4. Missing BBLITE_CCACHE binary triggers reconfigure.
    rmSync(ccacheBin);
    assert.equal(generatorWouldReconfigure(buildDir, genDir, root), true);
});
