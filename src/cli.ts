#!/usr/bin/env node
// First, so the modules evaluated after it are compiled through the cache.
import "./tooling/compile-cache.js";
import { resolve } from "node:path";
import { compilerRepositoryRoot } from "./repository-root.js";
import type { ResolvedCompileTarget } from "./cli-generate.js";
import {
    hostPageCompileOptions,
    isHostPagePath,
    readHostPage,
} from "./host-page.js";
import {
    getScene,
    registrySceneCompileOptions,
    sceneIdDiagnostics,
    type SceneDefinition,
} from "./scene-registry.js";
import {
    currentPackaging,
    entryGenerationId,
    generationIsCurrent,
    publicDirectoryMembership,
    recordGeneration,
    refreshBuildStamp,
} from "./generation-stamp.js";
import { holdDistLock } from "./dist-lock.js";
import { evaluatedEntryPath } from "./bake-cache.js";
import {
    buildsUnderConditions,
    pinnedBuildConditions,
} from "./compiler-node-flags.js";
import { parseArguments, type CliOptions } from "./cli-arguments.js";

function resolveCompileTarget(
    options: CliOptions,
    scene: SceneDefinition | undefined,
): ResolvedCompileTarget {
    if (options.scene !== undefined) {
        const registered = scene ?? getScene(options.scene);
        const sceneOptions = registrySceneCompileOptions(registered);
        const inputPath = evaluatedEntryPath(
            sceneOptions.fileName ?? resolve(registered.source),
        );
        return {
            inputPath,
            compileOptions: {
                ...sceneOptions,
                fileName: inputPath,
                environment: options.environment,
                ...(options.width ? { width: options.width } : {}),
                ...(options.height ? { height: options.height } : {}),
                ...(options.siteUrl ? { siteUrl: options.siteUrl } : {}),
            },
            outputPath: resolve(options.output ?? registered.output),
            idDiagnostics: sceneIdDiagnostics(registered),
        };
    }
    // An HTML page names its entry and is that entry's host UI. Its site
    // serves the deployment's public files unless given its own.
    const sitePublicDir = options.sitePublicDir ?? options.publicDir;
    const page = isHostPagePath(options.input)
        ? readHostPage({
              path: options.input,
              ...(options.siteRoot ? { root: options.siteRoot } : {}),
              ...(sitePublicDir ? { publicDir: sitePublicDir } : {}),
              ...(options.pageEntry ? { entry: options.pageEntry } : {}),
          })
        : undefined;
    if (!page && options.siteRoot)
        throw new Error("--site-root applies to an HTML page input.");
    if (!page && options.sitePublicDir)
        throw new Error("--site-public-dir applies to an HTML page input.");
    if (!page && options.pageEntry)
        throw new Error("--page-entry applies to an HTML page input.");
    const inputPath = evaluatedEntryPath(resolve(page?.entry ?? options.input));
    return {
        inputPath,
        compileOptions: {
            fileName: inputPath,
            environment: options.environment,
            ...(page ? hostPageCompileOptions(page) : {}),
            ...(options.title ? { title: options.title } : {}),
            ...(options.width ? { width: options.width } : {}),
            ...(options.height ? { height: options.height } : {}),
            ...(options.search ? { search: options.search } : {}),
            ...(options.initialSearch !== undefined
                ? { initialSearch: options.initialSearch }
                : {}),
            ...(options.publicDir ? { publicDir: options.publicDir } : {}),
            ...(options.mirrorPublicDir ? { mirrorPublicDir: true } : {}),
            ...(options.publicUrl ? { publicUrl: options.publicUrl } : {}),
            ...(options.siteUrl ? { siteUrl: options.siteUrl } : {}),
        },
        outputPath: resolve(options.output),
        idDiagnostics: options.idDiagnostics,
    };
}

async function main(): Promise<void> {
    const startedAt = Date.now();
    const options = parseArguments(process.argv.slice(2));
    const scene =
        options.scene !== undefined ? getScene(options.scene) : undefined;
    const conditions =
        options.scene !== undefined
            ? (scene?.conditions ?? [])
            : options.conditions;
    // The pin is read as the modules load, under the process's conditions;
    // `bblitec` starts the compiler under the ones its `--condition`s (or
    // `--scene` entry) name.
    if (!buildsUnderConditions(conditions))
        throw new Error(
            `--condition ${conditions.join(", ") || "(none)"} is not what this process resolves imports under (${pinnedBuildConditions().join(", ") || "none"}); run the compiler through bblitec.`,
        );
    // This process runs out of `dist/` too, and an ad-hoc generation probe is
    // exactly what runs beside somebody else's `npm run build`. A `compile`
    // fan-out's children already run under their parent's lock and take
    // nothing here.
    const repositoryRoot = compilerRepositoryRoot();
    holdDistLock(
        `generate ${options.scene !== undefined ? options.scene : options.input}`,
        repositoryRoot,
    );
    const target = resolveCompileTarget(options, scene);
    const { inputPath, outputPath } = target;
    const incremental =
        options.scene === undefined && options.incremental
            ? {
                  id: entryGenerationId(outputPath),
                  output: outputPath,
                  source: inputPath,
                  membership: () =>
                      publicDirectoryMembership(
                          options.publicDir,
                          options.sitePublicDir,
                      ),
              }
            : undefined;
    const listed = incremental?.membership() ?? "";
    // Key the parsed options, not the spelling or order of CLI flags. In
    // particular, equivalent --out paths already share one stamp file.
    const invocation = [
        process.cwd(),
        listed,
        JSON.stringify({ ...options, output: outputPath }),
    ];
    const reusable =
        process.env.BBLITE_COLD_BUILD !== "1" &&
        !process.env.BBLITE_STORAGE_REPORT
            ? incremental
            : undefined;
    if (reusable && generationIsCurrent(reusable, invocation, repositoryRoot)) {
        refreshBuildStamp(outputPath, { repositoryRoot });
        console.log(`Up to date: ${outputPath}`);
        return;
    }
    // Generation loads the IR, emitters and pinned composers. An unchanged
    // tree needs their content identities, not their execution.
    const { generate } = await import("./cli-generate.js");
    const { manifest, packaging } = await generate(
        target,
        incremental
            ? (projection) =>
                  reusable &&
                  currentPackaging(
                      reusable,
                      invocation,
                      projection,
                      repositoryRoot,
                  )
            : undefined,
    );
    if (incremental && listed === incremental.membership())
        recordGeneration(incremental, invocation, startedAt, {
            repositoryRoot,
            ...(packaging ? { packaging } : {}),
        });
    console.log(`Generated ${outputPath}`);
    if (!manifest) {
        console.log("Reused asset and engine generation.");
        return;
    }
    console.log(`Features: ${manifest.features.join(", ")}`);
    if (manifest.assets.length > 0) {
        console.log(
            `Assets: ${manifest.assets.map((asset) => asset.output).join(", ")}`,
        );
    }
}

main().catch((error: unknown) => {
    if (error instanceof Error) {
        console.error(error.message);
    } else {
        console.error(String(error));
    }
    process.exitCode = 1;
});
