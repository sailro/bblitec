/**
 * Executes Babylon Lite's own shader composer.
 *
 * `src/shader/shader-composer.ts` is a pure function over a `ShaderTemplate`
 * and a `ShaderFragment[]`, with no device and no browser globals, and the
 * pinned package ships it as an ES module. So the composed WGSL for a material
 * feature set can be *obtained* rather than reproduced — the same shape the HDR
 * prefilter and the drawn sprite atlas already use, and the second of the two
 * legitimate answers in the project's own rule: lower the pinned AST, or
 * execute the pinned code.
 *
 * This matters because the alternative was a transcription of the composed
 * fragment spliced by text marker, and every arm a transcription misses reads
 * as a small systematic shading bias — the clearcoat base-F0 remap reached a
 * published gate that way before the swap. Production composition goes through
 * `createPbrComposer` and `composeSceneStandardVariants`; this module owns
 * the pinned imports and extraction helpers they and the lifted builtins
 * share.
 */
import ts from "typescript";
import { stripAsyncAndAwait } from "./typescript-transpile.js";
import { importAugmentedModule } from "./pinned-module-loader.js";

import { javascriptModuleUrl } from "./data-url.js";
import { webgpuFlagNamespaces } from "./webgpu-flags.js";
import { rewriteModuleSpecifiers } from "./module-specifier-rewrite.js";
import {
    isPackageImportSpecifier,
    isRelativeSpecifier,
} from "./typescript-module-specifiers.js";
import { packageImportTarget } from "./pinned-build-conditions.js";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { dirname, join, resolve, relative } from "node:path";
import { compilerRepositoryRoot } from "./repository-root.js";
import { readUpstreamPin, sharedUpstreamStore } from "./upstream-source.js";

/**
 * The WebGPU flag namespaces, installed before the first pinned import.
 *
 * `engine/gpu-flags.ts` exists to shrink the bundle: it *snapshots*
 * `globalThis.GPUShaderStage` and its siblings into one-letter aliases at
 * module load, so a pinned module loaded in Node — where the namespaces do
 * not exist — captures `undefined` and fails the moment a descriptor reads
 * a flag. Installing them here rather than in each caller is what makes the
 * order right: every pinned import in generation goes through this module,
 * and a snapshot taken once cannot be corrected afterwards.
 *
 * Generation reads the WGSL and the binding tables a descriptor carries,
 * never its usage masks.
 */
for (const [name, values] of Object.entries(webgpuFlagNamespaces)) {
    const host = globalThis as unknown as Record<string, unknown>;
    if (host[name] === undefined) host[name] = values;
}

/** Cached per process: the pin cannot change while generation runs, and
 *  every pinned import and packaged-module read resolves through it. */
let pinnedLibraryRootCache: string | undefined;

export function pinnedLibraryRoot(): string {
    if (pinnedLibraryRootCache !== undefined) {
        return pinnedLibraryRootCache;
    }
    // Resolve through the pin the way `upstream-source.ts` does. The package
    // exports only its entry point, so `require.resolve` cannot reach the
    // individual modules, and the pin is the provenance the rest of generation
    // already reads.
    const repositoryRoot = compilerRepositoryRoot();
    const pin = readUpstreamPin(repositoryRoot);
    const packageRoot = resolve(
        repositoryRoot,
        "node_modules",
        ...pin.package.split("/"),
    );
    const library = join(packageRoot, "lib");
    if (!existsSync(library)) {
        throw new Error(
            `Pinned upstream package is not installed: ${pin.package}@${pin.version}. Run npm ci.`,
        );
    }
    pinnedLibraryRootCache = library;
    return library;
}

/**
 * Reads a packaged module's text from the pinned library, synchronously.
 *
 * The WGSL the background and utility builtins lift ships as string literals
 * inside compiled modules (raw imports carry no source-map entry), so the
 * literal has to be read out of the packaged text the way the solid skybox
 * already does. Synchronous because `lowerShaders` is.
 */
export function readPinnedLibraryModule(relativePath: string): string {
    return readFileSync(
        join(pinnedLibraryRoot(), pinnedImplementationPath(relativePath)),
        "utf8",
    );
}

/** Resolve implementation text through source maps rather than hashed chunk names. */
function pinnedImplementationPath(relativePath: string): string {
    const sourcePath = `src/${relativePath.replace(/\.js$/, ".ts")}`;
    const store = sharedUpstreamStore();
    return store.hasSource(sourcePath)
        ? store.packagedModulePath(sourcePath)
        : relativePath;
}

/**
 * Packaged module text, parsed once per distinct text: the literal readers
 * below are asked for several constants of the same module, and the pin
 * cannot change while generation runs.
 */
const packagedModuleFiles = new Map<string, ts.SourceFile>();

function packagedModuleFile(source: string): ts.SourceFile {
    const cached = packagedModuleFiles.get(source);
    if (cached) return cached;
    const file = ts.createSourceFile(
        "packaged-module.js",
        source,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.JS,
    );
    packagedModuleFiles.set(source, file);
    return file;
}

/**
 * The first variable a packaged module declares whose initializer the
 * predicate accepts, by name or -- `name` undefined -- under any name,
 * optionally only inside `[start, end)`.
 */
function packagedDeclaration<T extends ts.Expression>(
    source: string,
    accepts: (initializer: ts.Expression) => initializer is T,
    name?: string,
    range: { start: number; end: number } = { start: 0, end: source.length },
): { name: string; initializer: T } | undefined {
    const file = packagedModuleFile(source);
    let found: { name: string; initializer: T } | undefined;
    const visit = (node: ts.Node): void => {
        if (found || node.end <= range.start || node.pos >= range.end) return;
        if (
            ts.isVariableDeclaration(node) &&
            ts.isIdentifier(node.name) &&
            (name === undefined || node.name.text === name) &&
            node.initializer &&
            accepts(node.initializer) &&
            node.getStart(file) >= range.start &&
            node.end <= range.end
        ) {
            found = { name: node.name.text, initializer: node.initializer };
            return;
        }
        ts.forEachChild(node, visit);
    };
    visit(file);
    return found;
}

/** The comment line the package build leaves above a raw WGSL import's string. */
function rawShaderMarker(sourcePath: string): string {
    return `// ${sourcePath}?raw\n`;
}

/**
 * A raw WGSL import's string: the declaration under its source-path
 * comment, before the next comment line the build writes.
 */
export function extractPackagedRawShader(
    source: string,
    sourcePath: string,
): string {
    const marker = rawShaderMarker(sourcePath);
    const start = source.indexOf(marker);
    if (start < 0)
        throw new Error(`Pinned raw shader '${sourcePath}' was not found.`);
    const end = source.indexOf("\n//", start + marker.length - 1);
    const declaration = packagedDeclaration(
        source,
        ts.isStringLiteral,
        undefined,
        { start: start + marker.length, end: end < 0 ? source.length : end },
    );
    if (!declaration)
        throw new Error(
            `Pinned raw shader '${sourcePath}' has no string declaration.`,
        );
    return declaration.initializer.text;
}

const rawShaderCache = new Map<string, string>();

/** The pinned source of a packaged module and the binding its raw import of `sourcePath` names. */
function rawImportBinding(
    modulePath: string,
    sourcePath: string,
): { original: ts.SourceFile; imported: string } | undefined {
    const originalPath = `src/${modulePath.replace(/\.js$/, ".ts")}`;
    const store = sharedUpstreamStore();
    if (!store.hasSource(originalPath)) return undefined;
    const original = store.getSourceFile(originalPath);
    const imported = original.statements.find(
        (node): node is ts.ImportDeclaration =>
            ts.isImportDeclaration(node) &&
            ts.isStringLiteral(node.moduleSpecifier) &&
            node.moduleSpecifier.text.endsWith(`/${sourcePath}?raw`),
    )?.importClause?.name?.text;
    return imported ? { original, imported } : undefined;
}

/** Vite may inline a raw import into its call argument and remove the region. */
function inlinedRawShader(
    modulePath: string,
    sourcePath: string,
): string | undefined {
    const binding = rawImportBinding(modulePath, sourcePath);
    if (!binding) return undefined;
    const { original, imported } = binding;
    const uses: { callee: string; argument: number }[] = [];
    const collect = (node: ts.Node): void => {
        if (ts.isCallExpression(node))
            node.arguments.forEach((argument, index) => {
                if (ts.isIdentifier(argument) && argument.text === imported)
                    uses.push({
                        callee: node.expression.getText(original),
                        argument: index,
                    });
            });
        ts.forEachChild(node, collect);
    };
    collect(original);
    const packaged = ts.createSourceFile(
        modulePath,
        readPinnedLibraryModule(modulePath),
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.JS,
    );
    const values = new Set<string>();
    const read = (node: ts.Node): void => {
        if (ts.isCallExpression(node))
            for (const use of uses) {
                if (node.expression.getText(packaged) !== use.callee) continue;
                const argument = node.arguments[use.argument];
                if (argument && ts.isStringLiteral(argument))
                    values.add(argument.text);
            }
        ts.forEachChild(node, read);
    };
    read(packaged);
    return values.size === 1 ? [...values][0] : undefined;
}

/**
 * The module constants aliasing a raw import (`export const SCENE_UBO_WGSL =
 * sceneUniformsWgsl`), which Vite folds into one string under the alias.
 */
function rawShaderAliases(modulePath: string, sourcePath: string): string[] {
    const binding = rawImportBinding(modulePath, sourcePath);
    if (!binding) return [];
    const { original, imported } = binding;
    return original.statements.flatMap((statement) =>
        ts.isVariableStatement(statement)
            ? statement.declarationList.declarations.flatMap((declaration) =>
                  ts.isIdentifier(declaration.name) &&
                  declaration.initializer &&
                  ts.isIdentifier(declaration.initializer) &&
                  declaration.initializer.text === imported
                      ? [declaration.name.text]
                      : [],
              )
            : [],
    );
}

/** Find a raw import in the implementation or a shared dependency chunk. */
export function readPinnedRawShader(
    modulePath: string,
    sourcePath: string,
): string {
    const key = `${modulePath}:${sourcePath}`;
    const cached = rawShaderCache.get(key);
    if (cached !== undefined) return cached;
    const aliases = rawShaderAliases(modulePath, sourcePath);
    const visited = new Set<string>();
    const visit = (path: string): string | undefined => {
        if (visited.has(path)) return undefined;
        visited.add(path);
        const text = readFileSync(join(pinnedLibraryRoot(), path), "utf8");
        if (text.includes(rawShaderMarker(sourcePath)))
            return extractPackagedRawShader(text, sourcePath);
        for (const alias of aliases) {
            const folded = packagedDeclaration(text, ts.isStringLiteral, alias);
            if (folded) return folded.initializer.text;
        }
        const file = ts.createSourceFile(
            path,
            text,
            ts.ScriptTarget.Latest,
            false,
            ts.ScriptKind.JS,
        );
        for (const statement of file.statements) {
            if (
                (!ts.isImportDeclaration(statement) &&
                    !ts.isExportDeclaration(statement)) ||
                !statement.moduleSpecifier ||
                !ts.isStringLiteral(statement.moduleSpecifier) ||
                !statement.moduleSpecifier.text.startsWith(".")
            )
                continue;
            const dependency = relative(
                pinnedLibraryRoot(),
                resolve(
                    pinnedLibraryRoot(),
                    dirname(path),
                    statement.moduleSpecifier.text,
                ),
            );
            const found = visit(dependency);
            if (found !== undefined) return found;
        }
        return undefined;
    };
    const value =
        visit(pinnedImplementationPath(modulePath)) ??
        inlinedRawShader(modulePath, sourcePath);
    if (value === undefined)
        throw new Error(
            `Pinned raw shader '${sourcePath}' was not reachable from ${modulePath}.`,
        );
    rawShaderCache.set(key, value);
    return value;
}

/**
 * The value of the first `<name> = "..."` string declaration in packaged
 * module text, read off the module's AST so every escape the bundler emits
 * decodes the way the engine decodes it.
 */
export function extractPackagedStringLiteral(
    source: string,
    name: string,
): string {
    const declaration = packagedDeclaration(source, ts.isStringLiteral, name);
    if (!declaration) {
        throw new Error(`Pinned packaged literal '${name}' was not found.`);
    }
    return declaration.initializer.text;
}

/**
 * The text of the first `<name> = \`...\`` template declaration in packaged
 * module text. Only a substitution- and escape-free template qualifies — a
 * `${` inside means the pin turned the constant into a builder, which is a
 * contract change the caller must see rather than a string to guess at.
 */
export function extractPackagedTemplateLiteral(
    source: string,
    name: string,
): string {
    const declaration = packagedDeclaration(
        source,
        (initializer): initializer is ts.TemplateLiteral =>
            ts.isNoSubstitutionTemplateLiteral(initializer) ||
            ts.isTemplateExpression(initializer),
        name,
    );
    if (!declaration) {
        throw new Error(
            `Pinned packaged template literal '${name}' was not found.`,
        );
    }
    const literal = declaration.initializer;
    // Between the backticks, byte for byte as the package ships it.
    const value = source.slice(
        literal.getStart(literal.getSourceFile()) + 1,
        literal.end - 1,
    );
    if (!ts.isNoSubstitutionTemplateLiteral(literal) || value.includes("\\")) {
        throw new Error(
            `Pinned packaged template literal '${name}' is no longer a plain string.`,
        );
    }
    return value;
}

const pinnedModules = new Map<string, Promise<unknown>>();

/**
 * Import a module from the pinned package by its `lib`-relative path.
 *
 * Memoized like the augmented import below, and for the same reason: Node
 * dedupes the `import()` itself, but not the root join and the file-URL
 * build that produce its argument — and generation asks for the same handful
 * of pinned modules once per material it derives. `pinnedLibraryRoot()` is
 * already process-cached, so a path's URL cannot change under the memo.
 */
export async function importPinnedModule<T>(relativePath: string): Promise<T> {
    const cached = pinnedModules.get(relativePath);
    if (cached) return (await cached) as T;
    const pending = import(
        pathToFileURL(join(pinnedLibraryRoot(), relativePath)).href
    );
    pinnedModules.set(relativePath, pending);
    return (await pending) as T;
}

const requireModule = createRequire(import.meta.url);

/**
 * The same module instance {@link importPinnedModule} imports, loaded
 * synchronously, for a lowering that executes the pin while it compiles.
 * Node's synchronous `require` of an ES module shares the instance its
 * `import()` loads; a module graph with top-level await refuses.
 */
export function requirePinnedModule<T>(relativePath: string): T {
    return requireModule(join(pinnedLibraryRoot(), relativePath)) as T;
}

/**
 * A geometry task's attachment names as the pin's own enum values.
 *
 * All three material families compose an MRT arm from the same manifest
 * names, and the enum that resolves them is the pin's
 * `frame-graph/geometry-types.ts` — so the lookup and its refusal live here
 * rather than once per family. The import is memoized above, so asking three
 * times costs one read.
 */
/**
 * Attachments whose pinned writer only supports PBR materials
 * (`createEnvironmentSpecularTextureDescription` throws `#1460` for Standard
 * and Node materials). Multi-mode apps can carry both a PBR geometry task with
 * `ENVIRONMENT_SPECULAR` and a Standard geometry task without it, so non-PBR
 * composers skip PBR-only geometry tasks rather than composing dead arms that
 * the pin refuses.
 */
export function geometryAttachmentsPbrOnly(names: readonly string[]): boolean {
    return names.includes("ENVIRONMENT_SPECULAR");
}

export async function geometryAttachmentTypes(
    names: readonly string[],
): Promise<readonly number[]> {
    const types = await importPinnedModule<{
        GeometryTextureType: Record<string, number>;
    }>("frame-graph/geometry-types.js");
    let environmentSpecular: number | undefined;
    if (names.includes("ENVIRONMENT_SPECULAR")) {
        const composite = await importPinnedModule<{
            createEnvironmentSpecularTextureDescription: () => { type: number };
        }>("post-process/screen-space-reflection-composite.js");
        environmentSpecular =
            composite.createEnvironmentSpecularTextureDescription().type;
    }
    return names.map((name) => {
        if (
            name === "ENVIRONMENT_SPECULAR" &&
            environmentSpecular !== undefined
        )
            return environmentSpecular;
        const value = types.GeometryTextureType[name];
        if (value === undefined) {
            throw new Error(`Unknown geometry texture type '${name}'.`);
        }
        return value;
    });
}

/**
 * A geometry attachment's pinned default colour format
 * (`GEOMETRY_TEXTURE_DESCRIPTIONS[type].defaultFormat`), synchronously, for
 * the compiler and composition alike.
 */
export function geometryAttachmentDefaultFormat(name: string): string {
    const types = requirePinnedModule<{
        GeometryTextureType: Record<string, number>;
        GEOMETRY_TEXTURE_DESCRIPTIONS: readonly { defaultFormat: string }[];
    }>("frame-graph/geometry-types.js");
    let index = types.GeometryTextureType[name];
    if (index === undefined && name === "ENVIRONMENT_SPECULAR") {
        const composite = requirePinnedModule<{
            createEnvironmentSpecularTextureDescription: () => { type: number };
        }>("post-process/screen-space-reflection-composite.js");
        index = composite.createEnvironmentSpecularTextureDescription().type;
    }
    const description =
        index === undefined
            ? undefined
            : types.GEOMETRY_TEXTURE_DESCRIPTIONS[index];
    if (!description)
        throw new Error(`Pinned geometry types have no '${name}' description.`);
    return description.defaultFormat;
}

/**
 * The packaged module `importPinnedModule` loads for a pinned source: its
 * own facade, which re-exports a module Vite moved into a shared chunk
 * under its public names.
 */
export function pinnedSourceModule(sourcePath: string): string {
    return sourcePath.replace(/^src\//, "").replace(/\.ts$/, ".js");
}

const augmentedModules = new Map<string, Promise<unknown>>();

/**
 * Imports a pinned module with named module-local symbols also exported.
 *
 * Relative imports are anchored to the packaged module before the shared
 * loader exports its declarations and executes its original source.
 */
export async function importPinnedModuleWithExports<T>(
    relativePath: string,
    extraExports: readonly string[],
    redirects: ReadonlyMap<string, string> = new Map(),
): Promise<T> {
    // Cache the read and rewrite as well as the module execution.
    const key = `${relativePath}|${extraExports.join(",")}|${JSON.stringify([...redirects])}`;
    const cached = augmentedModules.get(key);
    if (cached) {
        return (await cached) as T;
    }
    const packaged = join(
        pinnedLibraryRoot(),
        pinnedImplementationPath(relativePath),
    );
    const loading = importAugmentedModule(
        anchorPinnedSpecifiers(packaged, redirects),
        packaged,
    ).then((bindings) => {
        for (const name of extraExports)
            if (!Object.hasOwn(bindings, name))
                throw new Error(
                    `Pinned ${relativePath} declares no module-scope '${name}'.`,
                );
        return bindings;
    });
    augmentedModules.set(key, loading);
    return (await loading) as T;
}

/** Pinned code with explicit transport redirects, retaining its async control flow. */
export function pinnedModuleUrl(
    relativePath: string,
    extraExports: readonly string[] = [],
    redirects: ReadonlyMap<string, string> = new Map(),
): string {
    return pinnedModuleTextUrl(
        relativePath,
        readPinnedLibraryModule(relativePath),
        extraExports,
        redirects,
    );
}

/** Anchor a transformed pinned module against its original import directory. */
export function pinnedModuleTextUrl(
    relativePath: string,
    source: string,
    extraExports: readonly string[] = [],
    redirects: ReadonlyMap<string, string> = new Map(),
): string {
    const anchored = anchorSpecifiersInText(
        source,
        join(pinnedLibraryRoot(), pinnedImplementationPath(relativePath)),
        redirects,
    );
    return javascriptModuleUrl(
        anchored +
            (extraExports.length
                ? `\nexport { ${extraExports.join(", ")} };\n`
                : ""),
    );
}

/**
 * Imports a pinned module whose own `fetch` generation answers.
 *
 * A pinned loader that fetches its container is still worth executing whole —
 * `loadSPZ` is a container fork, a gzip inflate, a parse and a TRS write, and
 * only the first three are things generation could reach any other way — but
 * it must not reach the network from inside a compile: the download cache is
 * what makes a corpus build survive an unavailable host. So `fetch` is
 * shadowed in the pinned module's own scope, exactly as
 * `importPinnedModuleUnasynced` shadows `Promise.all`, rather than patched
 * onto `globalThis`, where an asset materializing concurrently would see it.
 * The stand-in hands back a real `Response`, so `ok`, `status` and
 * `arrayBuffer()` behave as the pin's own fetch does.
 *
 * A sibling rather than an option on the importer above, for the reason
 * `importPinnedModuleObserving` is one: the module it returns is specific to
 * one caller's bytes, so it cannot join that function's memo, and it has no
 * module-local symbols to export. `release` drops the stand-in, which the
 * caller holds until the pinned function it came for has run — the stand-in
 * is called then, not at import.
 */
export async function importPinnedModuleFetching<T>(
    relativePath: string,
    fetchBytes: (url: string) => Uint8Array,
    redirects: ReadonlyMap<string, string> = new Map(),
    /** Module-local symbols also exported, as `importPinnedModuleWithExports` takes them. */
    extraExports: readonly string[] = [],
): Promise<{ module: T; release: () => void }> {
    const { hook, release } = installPinnedImportHook(
        (url: string, resolve: (response: Response) => void) => {
            // `Response` copies and windows the body itself, so this is a
            // view rather than a copy: the three-argument form is what makes
            // a `Uint8Array` over an unknown buffer type satisfy
            // `BufferSource`, and it saves a full asset copy — 17 MB and
            // 3 ms on the reached container.
            const bytes = fetchBytes(url);
            resolve(
                new Response(
                    new Uint8Array(
                        bytes.buffer as ArrayBuffer,
                        bytes.byteOffset,
                        bytes.byteLength,
                    ),
                ),
            );
        },
    );
    const modulePath = join(
        pinnedLibraryRoot(),
        pinnedImplementationPath(relativePath),
    );
    const shadowed = [
        "const fetch = (url) => new Promise((resolve) => " +
            `globalThis[${JSON.stringify(hook)}](url, resolve));`,
        anchorPinnedSpecifiers(modulePath, redirects),
        ...(extraExports.length
            ? [`export { ${extraExports.join(", ")} };`]
            : []),
    ].join("\n");
    return {
        module: (await import(javascriptModuleUrl(shadowed))) as T,
        release,
    };
}

/** Distinct per import, so two observed compositions never share a hook. */
let observationCount = 0;

/**
 * Installs a callback a generated shim module can reach, under a name
 * nothing else can collide with.
 *
 * Every pinned import that watches one of the pin's own imports, or stands
 * in for one, needs the same two things: a unique name, and the callback on
 * `globalThis` where a `data:` module can see it. Spelled once here, beside
 * the imports that use it, because a second naming convention is how two
 * shims come to share a hook.
 *
 * `release` removes it. An observer whose shim outlives the call keeps the
 * hook; a stand-in that runs once releases it.
 */
export function installPinnedImportHook<
    Arguments extends unknown[],
    Result = void,
>(
    callback: (...args: Arguments) => Result,
): { hook: string; release: () => void } {
    const hook = `__bblitecPinnedImport${observationCount++}`;
    const globals = globalThis as Record<string, unknown>;
    globals[hook] = callback;
    return {
        hook,
        release: () => {
            delete globals[hook];
        },
    };
}

/**
 * Imports a pinned module with some of its own imports observed.
 *
 * A composite post-process task is not a shader: it is a factory that calls
 * other factories, and what generation needs is which passes it built, in
 * which order, through which entry point. Nothing on the returned object says
 * so — the pin has no reason to record it — and reading it back out of the
 * task's own fields would be this port restating the composite's structure.
 *
 * So the composite's own text is imported through a `data:` URL exactly as
 * `importPinnedModuleWithExports` does, except that the specifiers named in
 * `observe` resolve to a shim: it re-exports the real module untouched and
 * wraps the named factories to announce each call. Only the module under
 * import is rewritten, which is enough because a composite calls its leaf
 * factories itself; what those leaves call in turn is the pin's own business.
 *
 * `record` is invoked with the entry point's name and its return value, in
 * call order, before the caller sees anything.
 */
export async function importPinnedModuleObserving<T>(
    relativePath: string,
    observe: Readonly<Record<string, readonly string[]>>,
    record: (symbol: string, value: unknown) => void,
): Promise<T> {
    const modulePath = join(
        pinnedLibraryRoot(),
        pinnedImplementationPath(relativePath),
    );
    // The shim module stays importable, so the hook it names is not
    // released.
    const { hook } = installPinnedImportHook(record);
    const shims = new Map<string, string>();
    for (const [specifier, symbols] of Object.entries(observe)) {
        const target = JSON.stringify(
            pathToFileURL(resolve(dirname(modulePath), specifier)).href,
        );
        const lines = [
            `import * as real from ${target};`,
            // `export *` skips a name the shim exports itself, so the wrapper
            // wins for the observed factories and every other export stays
            // the pin's own binding.
            `export * from ${target};`,
        ];
        for (const symbol of symbols) {
            lines.push(
                `export function ${symbol}(...args) {`,
                `  const value = real.${symbol}(...args);`,
                `  globalThis[${JSON.stringify(hook)}](${JSON.stringify(
                    symbol,
                )}, value);`,
                "  return value;",
                "}",
            );
        }
        shims.set(specifier, javascriptModuleUrl(lines.join("\n")));
    }
    return (await import(
        javascriptModuleUrl(anchorPinnedSpecifiers(modulePath, shims))
    )) as T;
}

/**
 * Module text with every relative specifier made importable, anchored
 * against the module's own directory unless a shim redirects it. Every
 * pinned import that has to leave the file system (a `data:` URL, an
 * augmented module, an executed shader builder) goes through this or, for
 * the unasynced import, through the same `rewriteModuleSpecifiers` with its
 * dynamic imports hoisted.
 */
export function anchorSpecifiersInText(
    text: string,
    modulePath: string,
    shims: ReadonlyMap<string, string> = new Map(),
): string {
    return rewriteModuleSpecifiers(text, modulePath, (specifier) =>
        anchorsSpecifier(specifier.text)
            ? {
                  specifier: anchoredSpecifier(
                      modulePath,
                      specifier.text,
                      shims,
                  ),
              }
            : undefined,
    );
}

/** A specifier the pinned package resolves itself: a sibling file or its own `#` import. */
function anchorsSpecifier(specifier: string): boolean {
    return (
        isRelativeSpecifier(specifier) || isPackageImportSpecifier(specifier)
    );
}

/**
 * A specifier as an importable URL: its shim, the file it names, or the
 * file the package's `imports` map selects under the build conditions.
 */
function anchoredSpecifier(
    modulePath: string,
    specifier: string,
    shims: ReadonlyMap<string, string>,
): string {
    const packageRoot = dirname(pinnedLibraryRoot());
    return (
        shims.get(specifier) ??
        pathToFileURL(
            isPackageImportSpecifier(specifier)
                ? resolve(
                      packageRoot,
                      packageImportTarget(packageRoot, specifier),
                  )
                : resolve(dirname(modulePath), specifier),
        ).href
    );
}

/** The pinned module's text with every relative specifier made importable. */
function anchorPinnedSpecifiers(
    modulePath: string,
    shims: ReadonlyMap<string, string> = new Map(),
): string {
    return anchorSpecifiersInText(
        readFileSync(modulePath, "utf8"),
        modulePath,
        shims,
    );
}

/**
 * Imports a pinned module with its `async`/`await` erased.
 *
 * The loader's `applyMaterial` hooks are `async` because the real `ctx`
 * decodes images; the stub `ctx` here produces every awaited value
 * synchronously, so the awaits are inert and the pin's text runs unchanged
 * with the keywords stripped. Three mechanical rewrites make that executable:
 *
 * - dynamic `import('…')` expressions are hoisted into eager namespace
 *   imports (`gltf-ext-dielectric.ts` lazy-loads its three `setPbrX`
 *   modules; eager loading is the same modules, which define functions and
 *   nothing else at load);
 * - the remaining relative specifiers are anchored to absolute URLs against
 *   the module's own directory, exactly as `importPinnedModuleWithExports`
 *   does, so the dependencies are the same instances the composer imports;
 * - `Promise.all` is shadowed by the identity it reduces to once nothing in
 *   the array is a promise.
 *
 * Everything that executes is still the pin's text. If the pin ever grows a
 * genuinely asynchronous step, a promise surfaces where a value is expected
 * and `assertPinnedSync` throws at generation time instead of drifting.
 */
export async function importPinnedModuleUnasynced(
    relativePath: string,
    extraExports: readonly string[] = [],
    redirects: ReadonlyMap<string, string> = new Map(),
    source?: string,
): Promise<Record<string, unknown>> {
    return (await import(
        pinnedModuleUnasyncedUrl(relativePath, extraExports, redirects, source)
    )) as Record<string, unknown>;
}

/** A synchronous recording module URL, reusable by a prepared source module graph. */
export function pinnedModuleUnasyncedUrl(
    relativePath: string,
    extraExports: readonly string[] = [],
    redirects: ReadonlyMap<string, string> = new Map(),
    source = readPinnedLibraryModule(relativePath),
): string {
    const modulePath = join(
        pinnedLibraryRoot(),
        pinnedImplementationPath(relativePath),
    );
    const hoisted: string[] = [];
    let dynamicIndex = 0;
    // A dynamic import becomes the namespace a hoisted static import binds;
    // every specifier, hoisted or static, resolves through the same shim map.
    const anchored = rewriteModuleSpecifiers(
        source,
        modulePath,
        (specifier) => {
            if (ts.isCallExpression(specifier.parent)) {
                const name = `__pinnedDynamicImport${dynamicIndex++}`;
                hoisted.push(
                    `import * as ${name} from ${JSON.stringify(
                        anchoredSpecifier(
                            modulePath,
                            specifier.text,
                            redirects,
                        ),
                    )};`,
                );
                return { expression: name };
            }
            return anchorsSpecifier(specifier.text)
                ? {
                      specifier: anchoredSpecifier(
                          modulePath,
                          specifier.text,
                          redirects,
                      ),
                  }
                : undefined;
        },
    );
    const text = stripAsyncAndAwait(anchored);
    const augmented = [
        ...hoisted,
        "const Promise = { all: (values) => values };",
        text,
        ...(extraExports.length > 0
            ? [`export { ${extraExports.join(", ")} };`]
            : []),
    ].join("\n");
    return javascriptModuleUrl(augmented);
}

/** Trips if an unasynced pinned function still produced a promise. */
export function assertPinnedSync<T>(value: T, what: string): T {
    if (
        typeof value === "object" &&
        value !== null &&
        typeof (value as { then?: unknown }).then === "function"
    ) {
        throw new Error(
            `Pinned ${what} returned a promise under the unasync transform; ` +
                `the pin's shape changed and the transform needs re-reading.`,
        );
    }
    return value;
}

/**
 * Extracts one top-level `fn` definition from composed WGSL, verbatim.
 *
 * Used to take a helper the renderer would otherwise transcribe — the coat's
 * `getR0RemappedForClearCoat` was the first — straight out of the pin's own
 * composed fragment, so a changed formula arrives here instead of drifting.
 * Braces nest only through the body, so a depth scan is enough.
 */
export function extractWgslFunction(source: string, name: string): string {
    const start = source.indexOf(`fn ${name}(`);
    if (start < 0) {
        throw new Error(`Pinned composed WGSL declares no function '${name}'.`);
    }
    let depth = 0;
    let seenBody = false;
    for (let index = start; index < source.length; index++) {
        const character = source[index];
        if (character === "{") {
            depth++;
            seenBody = true;
        } else if (character === "}") {
            depth--;
            if (seenBody && depth === 0) {
                return source.slice(start, index + 1);
            }
        }
    }
    throw new Error(`Pinned composed WGSL function '${name}' is unterminated.`);
}
