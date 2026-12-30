import {
    createServer,
    type IncomingMessage,
    type ServerResponse,
} from "node:http";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, relative, resolve, sep } from "node:path";
import type { Page } from "playwright-core";
import { HOST_PRIMARY_CANVAS_ID } from "./host-primary-canvas.js";
import type { ReferenceSettle } from "./scene-registry.js";
import { applyCaptureAnimationPose } from "./capture-animation-pose.js";
import {
    engineCaptureEntryUrl,
    engineFrameCaptureModule,
    waitForCapturedEngines,
} from "./capture-engine-frames.js";
import ts from "typescript";
import {
    isPackageImportSpecifier,
    moduleSpecifiers,
} from "./typescript-module-specifiers.js";
import { rewriteModuleSpecifiers } from "./module-specifier-rewrite.js";
import { pinnedLabPublicFile, servedFile } from "./pinned-lab-materializers.js";
import { packageImportTargets } from "./pinned-build-conditions.js";
import { evaluatedEntryPath } from "./bake-cache.js";

// ---------------------------------------------------------------------------
// Lazy module loads
//
// This module sits on the parity path's import chain, and the cached-
// reference path — every parity child in a matrix run — never calls the
// browser harness, the upstream source reader or the compiler symbols:
// `captureSuiteReference` returns before touching a browser when the golden
// is already on disk. Loading playwright-core and typescript statically here
// would cost every such child most of its startup for nothing, so each
// module is loaded on first use. The loads are synchronous (`require` of an ES module,
// which Node supports unflagged from 22.12 — `package.json` pins the
// engine) because the composers that need them (`suiteBrowserModule`,
// the suite server's on-demand transpile) are synchronous exports with
// callers outside this module.
// ---------------------------------------------------------------------------

const requireModule = createRequire(import.meta.url);

function lazyModule<T>(specifier: string): () => T {
    let loaded: T | undefined;
    return () => (loaded ??= requireModule(specifier) as T);
}

const browserHarness = lazyModule<typeof import("./browser-harness.js")>(
    "./browser-harness.js",
);
const upstreamSource = lazyModule<typeof import("./upstream-source.js")>(
    "./upstream-source.js",
);
const pinnedLabPublic = lazyModule<typeof import("./pinned-lab-public.js")>(
    "./pinned-lab-public.js",
);
const compilerSymbols = lazyModule<typeof import("./compiler/symbols.js")>(
    "./compiler/symbols.js",
);

/** The types this table is confident about, or undefined. */
function knownMimeType(path: string): string | undefined {
    const known = mimeType(path);
    return known === "application/octet-stream" ? undefined : known;
}

function mimeType(path: string): string {
    switch (extname(path).toLowerCase()) {
        case ".html":
            return "text/html; charset=utf-8";
        case ".js":
        case ".mjs":
            return "text/javascript; charset=utf-8";
        // A page's linked style sheet: Chromium applies none of another type.
        case ".css":
            return "text/css; charset=utf-8";
        case ".wasm":
            // Emscripten instantiates through `WebAssembly.instantiateStreaming`,
            // which requires this exact type and otherwise falls back to a
            // buffered instantiate with a console warning.
            return "application/wasm";
        default:
            return "application/octet-stream";
    }
}

/**
 * The inclusive byte span a `Range` header selects in a `size`-byte file, as
 * the demos' static file server reads it (`pal::packaged_range` natively):
 * one `bytes=first-last`, `bytes=first-` or `bytes=-suffix` range clamped to
 * the file, `null` where none is satisfiable, undefined (the whole file) for
 * another unit, several ranges or a malformed one.
 */
export function byteRange(
    header: string,
    size: number,
): readonly [number, number] | null | undefined {
    const match = /^bytes=(\d{0,15})-(\d{0,15})$/.exec(header);
    if (!match || (!match[1] && !match[2])) return undefined;
    const [first, last] = [match[1]!, match[2]!];
    if (!first) {
        const suffix = Number(last);
        return suffix === 0 || size === 0
            ? null
            : [size - Math.min(suffix, size), size - 1];
    }
    const start = Number(first);
    const end = last ? Number(last) : size - 1;
    if (end < start) return undefined;
    return start >= size ? null : [start, Math.min(end, size - 1)];
}

function serveLocalFile(
    response: ServerResponse,
    path: string,
    raw: boolean,
    range: string | undefined,
): void {
    if (raw) {
        response.writeHead(200, {
            "Content-Type": "text/javascript; charset=utf-8",
        });
        response.end(
            `export default ${JSON.stringify(readFileSync(path, "utf8"))};\n`,
        );
        return;
    }
    const bytes = readFileSync(path);
    const span =
        range === undefined ? undefined : byteRange(range, bytes.length);
    if (span === undefined) {
        response.writeHead(200, { "Content-Type": mimeType(path) });
        response.end(bytes);
        return;
    }
    if (span === null) {
        response.writeHead(416, { "Content-Range": `bytes */${bytes.length}` });
        response.end();
        return;
    }
    const [first, last] = span;
    response.writeHead(206, {
        "Content-Type": mimeType(path),
        "Content-Range": `bytes ${first}-${last}/${bytes.length}`,
        "Content-Length": String(last - first + 1),
    });
    response.end(bytes.subarray(first, last + 1));
}

/** The path a requested browser asset has under the pinned lab/public tree. */
export function pinnedLabPublicAssetPath(requestPath: string): string {
    const relative = requestPath.replace(/^\/+/, "");
    // Physics demos resolve this file beside their bundled demo module, but
    // the pinned lab publishes the shared binary once at public root. The
    // source-relative parity URL therefore needs the same bundler relocation.
    return relative.endsWith("/HavokPhysics.wasm") ||
        relative === "HavokPhysics.wasm"
        ? "HavokPhysics.wasm"
        : relative.replace(
              // A page served from the lab root requests its demo modules
              // beneath `lite/src/demos/`.
              /^(?:.*\/)?(?:lite\/src\/demos|(?:lite\/)?bundle\/demos)\//,
              "",
          );
}

/**
 * Recover a demo-public URL when an unbundled nested module repeats the demo
 * directory. Upstream serves every demo module from one bundle URL, so
 * `racer/track.ts` resolving `./racer/models/...` lands beside `racer.ts`.
 * The reference harness serves the exact modules separately; that same URL
 * consequently contains `.../demos/racer/racer/...`. Prefer the literal path
 * first, because applications such as Tetris intentionally commit that shape,
 * and use this bundle-equivalent alias only when the repeated path is absent.
 */
export function bundledDemoAssetPath(requestPath: string): string | undefined {
    const relative = requestPath.replace(/^\/+/, "").replaceAll("\\", "/");
    // The lab's demo modules, beneath the repository or the lab root.
    const marker = "lite/src/demos/";
    const markerIndex = relative.indexOf(marker);
    if (markerIndex < 0) return undefined;
    const prefix = relative.slice(0, markerIndex + marker.length);
    const parts = relative.slice(prefix.length).split("/");
    if (parts.length < 3 || parts[0] !== parts[1]) return undefined;
    return `${prefix}${[parts[0], ...parts.slice(2)].join("/")}`;
}

/**
 * Recover an asset URL emitted by a nested module when the upstream demo
 * bundler would have given every module the demo bundle's directory.
 *
 * Unlike the repeated-directory case above, a module such as
 * `quake/render/items.ts` can resolve `./librequake/maps/...` as
 * `quake/render/librequake/maps/...` in the unbundled harness even though the
 * bundle resolves it as `librequake/maps/...`. The source text does not expose
 * where its module directory ends and its asset path begins, so test each
 * progressively flattened path and accept only an existing repository file.
 * Literal and repeated-directory paths are still preferred by the server.
 */
export function flattenedBundledDemoAssetPath(
    requestPath: string,
    root = resolve("."),
): string | undefined {
    const relativePath = requestPath.replace(/^\/+/, "").replaceAll("\\", "/");
    const marker = "lite/src/demos/";
    const markerIndex = relativePath.indexOf(marker);
    if (markerIndex < 0) return undefined;
    const prefix = relativePath.slice(0, markerIndex + marker.length);
    const parts = relativePath.slice(prefix.length).split("/");
    for (let omitted = 1; omitted < parts.length; omitted += 1) {
        const candidate = `${prefix}${parts.slice(omitted).join("/")}`;
        if (servedFile(root, candidate) !== undefined) return candidate;
    }
    return undefined;
}

export type SuiteSourceTransform = (source: string) => string;

/** Fresh diagnostics only; omitted means the frozen-reference protocol. */
type SuiteAnimationPoseProtocol = "applied-group-pose-v1";

// The harness keeps its own marks on the document element: a page names its
// canvases as it likes. A program with nothing else to wait for is ready,
// and its fixed clock starts, once its entry module evaluates.
const entryReadyMarks =
    'document.documentElement.setAttribute("data-fixed-engine-starting", "true");' +
    'document.documentElement.setAttribute("data-capture-ready", "true");';
const fixedEngineStartPrefix = `document.getElementById(${JSON.stringify(HOST_PRIMARY_CANVAS_ID)})?.setAttribute("data-fixed-engine-starting", "true");\n    `;
const documentEngineStartPrefix =
    'document.documentElement.setAttribute("data-fixed-engine-starting", "true");\n    ';

/**
 * Arm the deterministic RAF clock in whichever module actually starts the
 * engine. Application entry points may delegate startup to a source-relative
 * helper, so this projection is applied both to the entry module and to every
 * TypeScript module the suite server transpiles on demand.
 */
function markFixedEngineStart(source: string, documentMarkers = false): string {
    const markerPrefix = documentMarkers
        ? documentEngineStartPrefix
        : fixedEngineStartPrefix;
    return source
        .replaceAll(
            "await startEngine(engine);",
            `${markerPrefix}await startEngine(engine);`,
        )
        .replaceAll(
            "void startEngine(engine);",
            `${markerPrefix}void startEngine(engine);`,
        );
}

/**
 * The served URL of the pinned package's index module — what every page
 * the suite server hosts imports the pin as. `pinnedPackageSpecifiers`
 * rewrites bare package names to it, and the drivers that write their own
 * page modules (basis transcode, node particles, the geometry impostor
 * shim) import the same spelling rather than retyping it.
 */
export const pinnedBrowserEntryUrl =
    "/node_modules/@babylonjs/lite/lib/index.js";

/**
 * The served URL of one pinned SUB-module, by its lib-relative path.
 *
 * A driver that imports the package index gets `pinnedBrowserEntryUrl`
 * above; one that reaches past it -- for a loader, a factory or a mesh
 * module the index does not re-export -- needs the same origin and the same
 * lib root with a different tail. That derivation is written here for the
 * reason the entry URL is: the suite server decides where the package is
 * served, and a driver retyping the prefix would drift from it silently.
 */
export function pinnedBrowserModuleUrl(relativePath: string): string {
    return pinnedBrowserEntryUrl.replace(/index\.js$/, relativePath);
}

/** The served URL of the pinned package's root. */
const pinnedPackageUrl = pinnedBrowserEntryUrl.replace(/lib\/index\.js$/, "");

/**
 * A pinned package module as every realm loading it reads it: its own `#`
 * imports (the package's `imports` field) rewritten to the served targets
 * the build conditions select, as a bundler resolves them. A document's
 * import map would not reach a module worker, whose own map is empty.
 */
function pinnedPackageModule(
    path: string,
    targets: ReadonlyMap<string, string>,
): string {
    return rewriteModuleSpecifiers(
        readFileSync(path, "utf8"),
        path,
        ({ text }) => {
            if (!isPackageImportSpecifier(text)) return undefined;
            const target = targets.get(text);
            if (target === undefined)
                throw new Error(
                    `${path}: the pinned package declares no '${text}' import.`,
                );
            return {
                specifier: pinnedPackageUrl + target.replace(/^\.\//, ""),
            };
        },
    );
}

/**
 * The scene source as the reference capture runs it: transpiled for the
 * browser, with the pinned package and asset URLs rewritten, and — for a
 * scene pinned to a pose — the seek the registry describes injected
 * before `registerScene`.
 *
 * Frozen-reference provenance includes this legacy time-write-and-pause
 * protocol. It does not apply ordinary property-controller poses: their
 * paused ticks return without evaluating. The opt-in applied-pose protocol
 * seeks each group's own frame rate with its engine and restores manager
 * blending; its different module digest keeps it out of legacy evidence.
 */
export function suiteBrowserModule(
    sourcePath: string,
    transform?: SuiteSourceTransform,
    captureTimeSeconds?: number,
    captureAnimationGroups?: string[],
    fixedAnimationFrame?: number,
    independentEngines?: number,
    animationPoseProtocol?: SuiteAnimationPoseProtocol,
    readyAfterEntry = false,
    documentMarkers = false,
): string {
    if (animationPoseProtocol !== undefined) {
        if (animationPoseProtocol !== "applied-group-pose-v1")
            throw new Error("Unknown animation capture protocol.");
        if (
            captureTimeSeconds === undefined ||
            !Number.isFinite(captureTimeSeconds) ||
            captureTimeSeconds < 0
        )
            throw new Error(
                "Applied animation capture needs a finite nonnegative pose.",
            );
        if (independentEngines !== undefined)
            throw new Error(
                "Applied animation capture requires one local scene engine.",
            );
    }
    // A side-effect entry (`import "./scene2";`) runs the module it imports.
    const entryPath = evaluatedEntryPath(resolve(sourcePath));
    const input = readFileSync(entryPath, "utf8");
    const transformed = transform ? transform(input) : input;
    if (
        animationPoseProtocol !== undefined &&
        transformed.split("await registerScene(scene);").length !== 2
    )
        throw new Error(
            "Applied animation capture needs one scene registration anchor.",
        );
    const freshPose =
        animationPoseProtocol === undefined
            ? undefined
            : (
                  `import { onBeforeRender as __captureOnBeforeRender, goToFrame as __captureGoToFrame } from "babylon-lite";\n` +
                  `const __captureApplyPose = ${applyCaptureAnimationPose.toString()};\n` +
                  transformed
              ).replace(
                  "await registerScene(scene);",
                  `let __animationSeekFrame = 0;
    __captureOnBeforeRender(scene, () => {
        __animationSeekFrame += 1;
        if (__animationSeekFrame === 10) {
            __captureApplyPose(${captureAnimationGroups?.length ? `[${captureAnimationGroups.join(", ")}]` : "scene.animationGroups"}, ${captureTimeSeconds}, engine, __captureGoToFrame);
            canvas.dataset.animationPoseProtocol = "applied-group-pose-v1";
            canvas.dataset.animationFrozen = "true";
        }
    });
    await registerScene(scene);`,
              );
    const framed =
        freshPose ??
        (captureTimeSeconds !== undefined
            ? (
                  `import { ` +
                  `onBeforeRender as __captureOnBeforeRender, ` +
                  `pauseAnimation as __capturePauseAnimation ` +
                  `} from "babylon-lite";\n` +
                  transformed
              ).replace(
                  "await registerScene(scene);",
                  `let __animationSeekFrame = 0;
    __captureOnBeforeRender(scene, () => {
        __animationSeekFrame += 1;
        if (__animationSeekFrame === 10) {
            for (const animationGroup of ${
                captureAnimationGroups?.length
                    ? `[${captureAnimationGroups.join(", ")}]`
                    : "scene.animationGroups"
            }) {
                animationGroup.currentTime = ${captureTimeSeconds};
                __capturePauseAnimation(animationGroup);
            }
            canvas.dataset.animationFrozen = "true";
        }
    });
    await registerScene(scene);`,
              )
            : transformed);
    const source = pinnedPackageSpecifiers(
        framed,
        independentEngines === undefined
            ? pinnedBrowserEntryUrl
            : engineCaptureEntryUrl,
    ).replaceAll(
        '"/brdf-lut.png"',
        `"https://raw.githubusercontent.com/BabylonJS/Babylon-Lite/${upstreamSource().readUpstreamPin().sourceVersion}/packages/babylon-lite/assets/brdf-lut.png"`,
    );
    const readySource = readyAfterEntry
        ? `${source}\n${entryReadyMarks}`
        : source.includes("dataset.ready")
          ? source
          : source.replace(
                "await startEngine(engine);",
                'await startEngine(engine); canvas.dataset.ready = "true";',
            );
    const fixedFrameSource =
        fixedAnimationFrame === undefined || independentEngines !== undefined
            ? readySource
            : markFixedEngineStart(readySource, documentMarkers);
    return browserHarness().transpileForBrowser(fixedFrameSource, entryPath);
}

/**
 * The sha256 hex digest of the module `suiteBrowserModule` composes for
 * these inputs — the identity of "the scene as the browser runs it": the
 * scene source, the injected pose, and the pinned package the transpile
 * resolves against. The golden-provenance manifest records the same
 * digest (`corpus-scenes.test.ts` checks it), and the instrumented
 * capture writes it into `capture-meta.json` so a reuse path can refuse
 * a capture taken from a scene module that has since moved.
 */
export function suiteBrowserModuleDigest(
    sourcePath: string,
    captureTimeSeconds?: number,
    captureAnimationGroups?: string[],
    fixedAnimationFrame?: number,
    independentEngines?: number,
    animationPoseProtocol?: SuiteAnimationPoseProtocol,
    documentMarkers = false,
): string {
    return createHash("sha256")
        .update(
            suiteBrowserModule(
                sourcePath,
                undefined,
                captureTimeSeconds,
                captureAnimationGroups,
                fixedAnimationFrame,
                independentEngines,
                animationPoseProtocol,
                false,
                documentMarkers,
            ),
        )
        .digest("hex");
}

/**
 * The pinned package's own specifiers, as the served page resolves them.
 *
 * A corpus scene imports the package two ways: by its bare name, and by a
 * SUBPATH for an entry point the index does not re-export — the PBR
 * tracking installer and the DDS background builder are both written that
 * way. A browser resolves neither, so both are rewritten to the published
 * module: a subpath to the one the package emits for its pinned module
 * (`babylonSubpathModule`), under `lib/`.
 *
 * The shared module AST rewriter preserves quote styles and leaves ordinary
 * strings and comments untouched.
 */
function pinnedPackageSpecifiers(
    source: string,
    entryUrl = pinnedBrowserEntryUrl,
): string {
    const {
        babylonPackages,
        babylonSubpathModule,
        physicsEngineModulePackage,
    } = compilerSymbols();
    const entries: Readonly<Record<string, string>> = {
        [physicsEngineModulePackage]: `/node_modules/${physicsEngineModulePackage}/lib/esm/HavokPhysics_es.js`,
        "@recast-navigation/core":
            "/node_modules/@recast-navigation/core/dist/index.mjs",
        "@recast-navigation/generators":
            "/node_modules/@recast-navigation/generators/dist/index.mjs",
        "@recast-navigation/wasm/wasm":
            "/node_modules/@recast-navigation/wasm/dist/recast-navigation.wasm.js",
    };
    return rewriteModuleSpecifiers(source, "reference.js", ({ text }) => {
        const module = babylonSubpathModule(text);
        if (module !== undefined)
            return {
                specifier: `/node_modules/@babylonjs/lite/lib/${module.slice("src/".length, -".ts".length)}.js`,
            };
        if ((babylonPackages as readonly string[]).includes(text))
            return { specifier: entryUrl };
        const specifier = Object.hasOwn(entries, text)
            ? entries[text]
            : undefined;
        return specifier === undefined ? undefined : { specifier };
    }).replaceAll(
        "import.meta.env",
        '(import.meta.env ?? { BASE_URL: "/", MODE: "production", PROD: true, DEV: false, SSR: false })',
    );
}

/**
 * The pinned deterministic Math.random contract: mulberry32 over seed 1,
 * matching bbl::js::random_js in native/include/bblite/js_data.hpp. The
 * stub runs in a plain script before the scene module loads.
 */
const seededRandomScript =
    "Math.random = (() => { let s = 1 >>> 0; return () => {" +
    " s = (s + 0x6D2B79F5) | 0;" +
    " let t = Math.imul(s ^ (s >>> 15), 1 | s);" +
    " t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;" +
    " return ((t ^ (t >>> 14)) >>> 0) / 4294967296;" +
    " }; })();";

/** Where a capture page records its engine canvases. */
const engineCanvasRecordKey = "bblite.capture.engine-canvases";

/**
 * Records each engine canvas -- one given a WebGPU context, or handed to a
 * worker engine -- from before any page script runs: the canvas-only
 * screenshot keeps them alone (`screenshotScenePage`), and asking a canvas
 * for a context afterwards would create one on a canvas that has none.
 */
const engineCanvasRecorderScript =
    "(() => { const engines = new WeakSet();" +
    ` Object.defineProperty(window, Symbol.for(${JSON.stringify(engineCanvasRecordKey)}), { value: engines });` +
    " const getContext = HTMLCanvasElement.prototype.getContext;" +
    " HTMLCanvasElement.prototype.getContext = function (type, ...rest) {" +
    " const context = getContext.call(this, type, ...rest);" +
    ' if (context && type === "webgpu") engines.add(this);' +
    " return context; };" +
    " const transfer = HTMLCanvasElement.prototype.transferControlToOffscreen;" +
    " HTMLCanvasElement.prototype.transferControlToOffscreen = function () {" +
    " engines.add(this); return transfer.call(this); }; })();";

interface SuiteCaptureOptions {
    /**
     * The bundler conditions the page resolves the pin's `#` imports under
     * (a right-handed twin's `babylon-lite-rh`); this process's own by default.
     */
    conditions?: readonly string[];
    /** Preserve browser scrollbars, including their layout width. */
    showScrollbars?: boolean;
    /** CSS canvas size for device-local diagnostics; canonical references use 1280x720. */
    viewport?: { width: number; height: number };
    seededRandom?: boolean;
    sourcePath?: string;
    /** Freeze requestAnimationFrame at an exact positive native 60 Hz frame. */
    fixedAnimationFrame?: number;
    /** Each engine freezes independently after this frame, in any realm. */
    independentEngines?: number;
    /** Capture once the canvas dataset settles (`referenceSettle`). */
    settle?: ReferenceSettle;
    /** Immutable upstream HTML; replace its single bundled module URL only. */
    hostPage?: string;
    /**
     * Extra modules served by path, ahead of the repository lookup. A
     * diagnostic that has to intercept a pinned entry point re-exports the
     * pinned module from one of these instead of editing the package, so the
     * capture still runs the pinned code.
     */
    virtualModules?: Readonly<Record<string, string>>;
    /**
     * Extra binary payloads served by path. A pinned loader that fetches its
     * own asset is handed a loopback URL to these rather than the remote one,
     * so the bytes come from the same download cache every other asset uses
     * and a recompile asks the network for nothing it already has.
     */
    virtualAssets?: Readonly<Record<string, Uint8Array>>;
    /**
     * The query string the page is served at, when the scene's own parity
     * spec serves one (`"?seekTime=0"`). The compiler folds the same text,
     * so the native scene takes the branch the reference page takes.
     */
    search?: string;
    /**
     * The directory `/` paths name, for a page outside the repository: its
     * modules and files are served from it before the repository's.
     */
    siteRoot?: string;
    /** The directory the site serves at "/" ahead of its root, as Vite does. */
    publicDir?: string;
    /**
     * The program starts no engine and writes no canvas readiness: it is
     * ready, and its fixed clock starts, once its entry module evaluates.
     */
    readyAfterEntry?: boolean;
    /** HTML entry contract; omitted preserves frozen corpus module bytes. */
    documentMarkers?: boolean;
}

/** Full-page capture is the product default; zero requests a canvas-only
 * attribution capture. */
export function captureUiEnabled(
    environment: NodeJS.ProcessEnv = process.env,
): boolean {
    return environment.BBLITE_CAPTURE_UI !== "0";
}

/**
 * An immutable host page whose one module entry loads `entryPath`: a
 * `src` module script, or an inline loader (`await import("/src/main.ts")`)
 * whose one imported specifier is rewritten.
 */
function hostPageWithEntry(page: string, entryPath: string): string {
    const sourced = /<script\s+type="module"\s+src="[^"]+"\s*><\/script>/g;
    const inline = /(<script\s+type="module"\s*>)([\s\S]*?)(<\/script>)/g;
    const sources = [...page.matchAll(sourced)].length;
    const [loader, ...others] = page.matchAll(inline);
    if (sources === 1 && !loader)
        return page.replace(
            sourced,
            `<script type="module" src="${entryPath}"></script>`,
        );
    if (sources > 0 || !loader || others.length > 0)
        throw new Error(
            "Capture host page must have exactly one module entry.",
        );
    const [, open = "", script = "", close = ""] = loader;
    const literals = moduleSpecifiers(
        ts.createSourceFile("loader.ts", script, ts.ScriptTarget.ES2022, true),
    );
    if (new Set(literals.map((literal) => literal.text)).size !== 1)
        throw new Error(
            "Capture host page's inline module script must import one entry.",
        );
    let rewritten = script;
    for (const literal of [...literals].reverse())
        rewritten =
            rewritten.slice(0, literal.getStart()) +
            JSON.stringify(entryPath) +
            rewritten.slice(literal.getEnd());
    return page.replace(inline, () => open + rewritten + close);
}

export function createSuiteSceneServer(
    moduleSource: string,
    options: SuiteCaptureOptions = {},
): ReturnType<typeof createServer> {
    const root = resolve(".");
    // A page outside the repository is served from its site root, and the
    // repository still serves the pinned packages beneath it.
    const siteRoot = options.siteRoot ? resolve(options.siteRoot) : root;
    const servedRoots = siteRoot === root ? [root] : [siteRoot, root];
    const publicDir = options.publicDir
        ? resolve(options.publicDir)
        : undefined;
    const { width, height } = options.viewport ?? { width: 1280, height: 720 };
    if (
        !Number.isSafeInteger(width) ||
        !Number.isSafeInteger(height) ||
        width < 1 ||
        height < 1
    ) {
        throw new Error(
            "Capture viewport must have positive integer dimensions.",
        );
    }
    const entryPath = options.sourcePath
        ? `/${relative(
              siteRoot,
              evaluatedEntryPath(resolve(options.sourcePath)),
          )
              .split(sep)
              .join("/")
              .replace(/\.ts$/, ".js")}`
        : "/scene.js";
    // Plain scripts that run before every page script.
    const startScripts =
        `<script>${engineCanvasRecorderScript}</script>\n` +
        (options.seededRandom
            ? `<script>${seededRandomScript}</script>\n`
            : "");
    const fixedFrameScript =
        options.fixedAnimationFrame === undefined ||
        options.independentEngines !== undefined
            ? ""
            : `<script>${fixedAnimationFrameScript(options.fixedAnimationFrame)}</script>\n`;
    const rightHandedAttribute = options.conditions?.includes("babylon-lite-rh")
        ? ' data-right-handed="true"'
        : "";
    let html = `<!doctype html><html><head><meta name="referrer" content="no-referrer"><style>
html,body,canvas{margin:0;width:${width}px;height:${height}px;overflow:hidden;display:block}
</style></head><body><canvas id="${HOST_PRIMARY_CANVAS_ID}" width="${width}" height="${height}"${rightHandedAttribute}></canvas>
${startScripts}${fixedFrameScript}<script type="module" src="${entryPath}"></script></body></html>`;
    if (options.hostPage) {
        const original = readFileSync(resolve(options.hostPage), "utf8");
        html = hostPageWithEntry(original, entryPath).replace(
            "<head>",
            `<head>${startScripts}${fixedFrameScript}`,
        );
    }
    const capturedEngines = new Set<string>();
    if (
        options.independentEngines !== undefined &&
        (!Number.isSafeInteger(options.independentEngines) ||
            options.independentEngines < 1 ||
            options.fixedAnimationFrame === undefined)
    ) {
        throw new Error(
            "Independent-engine capture requires a positive engine count and a fixed frame.",
        );
    }
    const pinnedAssets = new Map<
        string,
        { bytes: Uint8Array; contentType: string }
    >();
    const packageImports = packageImportTargets(
        upstreamSource().pinnedPackageRoot(),
        options.conditions,
    );
    const packageModules = new Map<string, string>();
    const handleRequest = async (
        request: IncomingMessage,
        response: ServerResponse,
    ): Promise<void> => {
        const url = new URL(request.url ?? "/", "http://127.0.0.1");
        if (
            options.independentEngines !== undefined &&
            url.pathname === engineCaptureEntryUrl
        ) {
            response.writeHead(200, {
                "Content-Type": "text/javascript; charset=utf-8",
            });
            response.end(
                engineFrameCaptureModule(
                    options.fixedAnimationFrame!,
                    pinnedBrowserEntryUrl,
                ),
            );
            return;
        }
        if (
            options.independentEngines !== undefined &&
            url.pathname === "/__capture/engines"
        ) {
            const id = url.searchParams.get("id");
            if (request.method === "POST" && id) capturedEngines.add(id);
            response.writeHead(200, { "Content-Type": "application/json" });
            response.end(
                JSON.stringify({
                    completed: capturedEngines.size,
                    expected: options.independentEngines,
                }),
            );
            return;
        }
        // Chromium asks for this on every page it opens. Without an arm it
        // falls all the way through to the pinned-asset fetch below, so each
        // capture pays a raw.githubusercontent.com round trip to be told the
        // lab has no favicon either, and then logs the 404 through the
        // console-error hook as though a scene had failed.
        if (url.pathname === "/favicon.ico") {
            response.writeHead(204);
            response.end();
            return;
        }
        if (url.pathname === "/scene.html") {
            response.writeHead(200, {
                "Content-Type": "text/html; charset=utf-8",
            });
            response.end(html);
            return;
        }
        if (url.pathname === entryPath) {
            response.writeHead(200, {
                "Content-Type": "text/javascript; charset=utf-8",
            });
            response.end(moduleSource);
            return;
        }
        const virtualModule = options.virtualModules?.[url.pathname];
        if (virtualModule !== undefined) {
            response.writeHead(200, {
                "Content-Type": "text/javascript; charset=utf-8",
            });
            response.end(virtualModule);
            return;
        }
        const virtualAsset = options.virtualAssets?.[url.pathname];
        if (virtualAsset !== undefined) {
            response.writeHead(200, {
                "Content-Type": mimeType(url.pathname),
            });
            response.end(virtualAsset);
            return;
        }
        const relative = decodeURIComponent(url.pathname).replace(/^\/+/, "");
        // The site's public files serve first, untransformed, as Vite
        // serves them; then its root's.
        const publicPath =
            publicDir === undefined
                ? undefined
                : servedFile(publicDir, relative);
        if (publicPath !== undefined) {
            serveLocalFile(
                response,
                publicPath,
                url.search === "?raw",
                request.headers.range,
            );
            return;
        }
        for (const servedRoot of servedRoots) {
            const path = url.pathname.endsWith(".ts")
                ? undefined
                : servedFile(servedRoot, relative);
            // Local TypeScript modules transpile on demand. Corpus scenes
            // write both specifier styles: the ESM ".js" one the demo build
            // rewrites, and the bare extensionless one bundlers resolve (the
            // sprite scenes import `../_shared/sprite-atlas-image`), so the
            // sibling to compile is found either way.
            if (path === undefined) {
                const typescriptPath = servedFile(
                    servedRoot,
                    url.pathname.endsWith(".ts")
                        ? relative
                        : url.pathname.endsWith(".js")
                          ? `${relative.slice(0, -3)}.ts`
                          : `${relative}.ts`,
                );
                if (typescriptPath !== undefined) {
                    const sourceText = readFileSync(typescriptPath, "utf8");
                    const fixedFrameSource =
                        options.fixedAnimationFrame === undefined ||
                        options.independentEngines !== undefined
                            ? sourceText
                            : markFixedEngineStart(
                                  sourceText,
                                  options.documentMarkers,
                              );
                    const moduleText = pinnedPackageSpecifiers(
                        fixedFrameSource,
                        options.independentEngines === undefined
                            ? pinnedBrowserEntryUrl
                            : engineCaptureEntryUrl,
                    );
                    response.writeHead(200, {
                        "Content-Type": "text/javascript; charset=utf-8",
                    });
                    response.end(
                        browserHarness().transpileForBrowser(
                            moduleText,
                            typescriptPath,
                        ),
                    );
                    return;
                }
            } else if (
                url.pathname.startsWith(pinnedPackageUrl) &&
                path.endsWith(".js") &&
                url.search !== "?raw"
            ) {
                let source = packageModules.get(path);
                if (source === undefined) {
                    source = pinnedPackageModule(path, packageImports);
                    packageModules.set(path, source);
                }
                response.writeHead(200, {
                    "Content-Type": "text/javascript; charset=utf-8",
                });
                response.end(source);
                return;
            } else {
                serveLocalFile(
                    response,
                    path,
                    url.search === "?raw",
                    request.headers.range,
                );
                return;
            }
        }
        // A demo module's bundle-relative asset, beneath the root serving it.
        for (const servedRoot of servedRoots) {
            const bundledRelative = bundledDemoAssetPath(relative);
            const bundledPath =
                bundledRelative === undefined
                    ? undefined
                    : servedFile(servedRoot, bundledRelative);
            if (bundledPath !== undefined) {
                response.writeHead(200, {
                    "Content-Type": mimeType(bundledPath),
                });
                response.end(readFileSync(bundledPath));
                return;
            }
            const flattenedRelative = flattenedBundledDemoAssetPath(
                relative,
                servedRoot,
            );
            const flattenedPath =
                flattenedRelative === undefined
                    ? undefined
                    : resolve(servedRoot, flattenedRelative);
            if (flattenedPath !== undefined) {
                response.writeHead(200, {
                    "Content-Type": mimeType(flattenedPath),
                });
                response.end(readFileSync(flattenedPath));
                return;
            }
        }
        // Pinned lab/public assets back every scene source: corpus
        // scenes and project-owned gates share the demo asset roots.
        {
            const publicPath = pinnedLabPublicFile(
                root,
                pinnedLabPublicAssetPath(relative),
            );
            if (publicPath) {
                response.writeHead(200, {
                    "Content-Type": mimeType(publicPath),
                });
                response.end(readFileSync(publicPath));
                return;
            }
            const cached = pinnedAssets.get(url.pathname);
            if (cached) {
                response.writeHead(200, {
                    "Content-Type": cached.contentType,
                });
                response.end(cached.bytes);
                return;
            }
            const assetUrl =
                pinnedLabPublic().pinnedLabPublicUrl() +
                pinnedLabPublicAssetPath(relative);
            let fetched: Response;
            try {
                fetched = await fetch(assetUrl, {
                    signal: AbortSignal.timeout(30_000),
                });
            } catch (error: unknown) {
                response.writeHead(502);
                response.end(
                    error instanceof Error ? error.message : String(error),
                );
                return;
            }
            if (fetched.ok) {
                const asset = {
                    bytes: new Uint8Array(await fetched.arrayBuffer()),
                    // raw.githubusercontent.com serves every blob as
                    // octet-stream, which `WebAssembly.instantiateStreaming`
                    // refuses; the extension is the better authority
                    // wherever this table knows the type.
                    contentType:
                        knownMimeType(url.pathname) ??
                        fetched.headers.get("content-type") ??
                        mimeType(url.pathname),
                };
                pinnedAssets.set(url.pathname, asset);
                response.writeHead(200, {
                    "Content-Type": asset.contentType,
                });
                response.end(asset.bytes);
                return;
            }
        }
        response.writeHead(404);
        response.end("Not found");
    };
    return createServer((request, response) => {
        void handleRequest(request, response).catch((error: unknown) => {
            const failure =
                error instanceof Error ? error : new Error(String(error));
            console.error("Capture server request failed:", failure);
            if (response.headersSent) {
                response.destroy(failure);
                return;
            }
            response.writeHead(500, {
                "Content-Type": "text/plain; charset=utf-8",
            });
            response.end(failure.message);
        });
    });
}

/**
 * A deterministic browser RAF turn queue. It retains browser registration
 * order (engine render first, application callback second), pins
 * `performance.now()` to the same 60 Hz clock, and stops only after every
 * callback on the requested frame has run.
 */
export function fixedAnimationFrameScript(targetFrame: number): string {
    if (!Number.isInteger(targetFrame) || targetFrame < 1) {
        throw new Error(`Invalid fixed animation frame '${targetFrame}'.`);
    }
    return `(() => {
const nativeRaf = window.requestAnimationFrame.bind(window);
const nativeCancelRaf = window.cancelAnimationFrame.bind(window);
const nativeSetTimeout = window.setTimeout.bind(window);
const nativeClearTimeout = window.clearTimeout.bind(window);
const nativeSetInterval = window.setInterval.bind(window);
const nativeClearInterval = window.clearInterval.bind(window);
const step = 1000 / 60;
const target = ${targetFrame};
let frame = -1;
let engineStartFrame = -1;
let now = 0;
let nextId = 1;
let scheduled = false;
let flushing = false;
let nativeId = 0;
let done = false;
const callbacks = new Map();
const timeouts = new Map();
const intervals = new Map();
let nextTimerId = 1000000000;
// CSS uses the document timeline, independently of the JavaScript clock.
// Keep each effect at its own age: a late transition must not inherit the
// whole capture time. Weak keys release completed and replaced effects.
const animationEpochs = new WeakMap();
const advanceCssAnimations = () => {
    for (const animation of document.getAnimations()) {
        if (!(animation instanceof CSSAnimation) && !(animation instanceof CSSTransition)) continue;
        let epoch = animationEpochs.get(animation);
        if (epoch === undefined) {
            epoch = now;
            animationEpochs.set(animation, epoch);
        }
        animation.pause();
        animation.currentTime = now - epoch;
    }
};
const engineStarting = () =>
    engineStartFrame >= 0 ||
    document.documentElement.dataset.fixedEngineStarting === "true" ||
    document.getElementById(${JSON.stringify(HOST_PRIMARY_CANVAS_ID)})?.dataset.fixedEngineStarting === "true";
// A timer keeps its native handle while it runs on wall time.
const fixedTimers = (timers) =>
    Array.from(timers.entries()).filter(([, timer]) => timer.native === undefined);
const releaseNativeTimer = (timer) => {
    if (timer.native === undefined) return;
    (timer.period === undefined ? nativeClearTimeout : nativeClearInterval)(timer.native);
    timer.native = undefined;
};
const schedule = () => {
    if (
        scheduled || flushing || done ||
        (callbacks.size === 0 && fixedTimers(timeouts).length === 0 &&
            fixedTimers(intervals).length === 0)
    ) return;
    scheduled = true;
    nativeId = nativeRaf(() => {
        scheduled = false;
        flushing = true;
        frame += 1;
        const marks = document.documentElement;
        if (engineStartFrame < 0 && engineStarting()) {
            engineStartFrame = frame;
            for (const timers of [timeouts, intervals])
                for (const timer of timers.values()) releaseNativeTimer(timer);
        }
        // Native initialization is synchronous and its deterministic clock
        // starts with the render loop. Keep browser initialization at the
        // same zero epoch even when async pipeline work consumes RAF turns.
        now = engineStartFrame < 0
            ? 0
            : (frame - engineStartFrame) * step;
        advanceCssAnimations();
        const due = Array.from(callbacks.entries());
        callbacks.clear();
        for (const [id, callback] of due) {
            if (id > 0) callback(now);
        }
        // Native drains browser timers after the frame's render callbacks,
        // against this same deterministic clock, so UI state and CSS-adjacent
        // application state do not continue on wall time while rendering
        // runs at 60 Hz. A timer the program set before starting the engine
        // is due its delay after the engine epoch, the time it was set at.
        const dueTimeouts = fixedTimers(timeouts).filter(
            ([, timer]) => timer.due <= now
        );
        for (const [id, timer] of dueTimeouts) {
            timeouts.delete(id);
            timer.callback(...timer.args);
        }
        const dueIntervals = fixedTimers(intervals).filter(
            ([, timer]) => timer.due <= now
        );
        for (const [, timer] of dueIntervals) {
            timer.due += timer.period;
            timer.callback(...timer.args);
        }
        advanceCssAnimations();
        const captureFrame = engineStartFrame < 0
            ? -1
            : frame - engineStartFrame;
        marks.dataset.fixedAnimationFrame = String(frame);
        marks.dataset.fixedCaptureFrame = String(captureFrame);
        marks.dataset.fixedAnimationCallbacks = String(due.length);
        if (
            (document.querySelector('canvas[data-ready="true"]') !== null ||
                marks.dataset.captureReady === "true") &&
            engineStartFrame >= 0 &&
            frame - engineStartFrame >= target
        ) {
            flushing = false;
            done = true;
        } else {
            // startEngine resolves inside its first RAF. Let that promise
            // continuation register application RAF callbacks before the
            // engine's already-rearmed callback starts the following turn.
            queueMicrotask(() => {
                flushing = false;
                schedule();
            });
        }
    });
};
window.requestAnimationFrame = (callback) => {
    const id = nextId++;
    callbacks.set(id, callback);
    schedule();
    return id;
};
window.cancelAnimationFrame = (id) => {
    callbacks.delete(id);
    if (scheduled && callbacks.size === 0) {
        nativeCancelRaf(nativeId);
        scheduled = false;
    }
};
const addTimer = (timers, callback, args, delay, period) => {
    const id = nextTimerId++;
    const timer = {
        callback: typeof callback === "function" ? callback : () => eval(callback),
        args,
        due: now + delay,
        period,
        native: undefined,
    };
    timers.set(id, timer);
    if (engineStarting()) {
        schedule();
        return id;
    }
    // Setup may wait for its timers: they run on wall time until the engine
    // starts, which takes over the ones still pending.
    const fire = () => {
        if (engineStarting()) {
            releaseNativeTimer(timer);
            schedule();
            return;
        }
        if (period === undefined) timers.delete(id);
        timer.callback(...timer.args);
    };
    timer.native = period === undefined
        ? nativeSetTimeout(fire, delay)
        : nativeSetInterval(fire, period);
    return id;
};
const clearTimer = (id) => {
    for (const timers of [timeouts, intervals]) {
        const timer = timers.get(id);
        if (timer === undefined) continue;
        releaseNativeTimer(timer);
        timers.delete(id);
    }
};
window.setTimeout = (callback, delay = 0, ...args) =>
    addTimer(timeouts, callback, args, Math.max(0, Number(delay) || 0));
window.setInterval = (callback, delay = 0, ...args) => {
    const period = Math.max(1, Number(delay) || 0);
    return addTimer(intervals, callback, args, period, period);
};
window.clearTimeout = clearTimer;
window.clearInterval = clearTimer;
Object.defineProperty(window.performance, "now", {
    configurable: true,
    value: () => now,
});
})();`;
}

export async function captureSuiteReference(
    sourcePath: string,
    referencePath: string,
    force: boolean,
    transform?: SuiteSourceTransform,
    captureTimeSeconds?: number,
    captureAnimationGroups?: string[],
    options: SuiteCaptureOptions = {},
): Promise<void> {
    if (existsSync(referencePath) && !force) return;
    // Past the cached-reference early return, the browser is genuinely
    // needed; only now does the harness (playwright + typescript) load.
    const {
        referenceScreenshotBrowserArgs,
        waitForSceneReady,
        withBrowserPage,
    } = browserHarness();
    const moduleSource = suiteBrowserModule(
        sourcePath,
        transform,
        captureTimeSeconds,
        captureAnimationGroups,
        options.fixedAnimationFrame,
        options.independentEngines,
        undefined,
        options.readyAfterEntry,
        options.documentMarkers,
    );
    const server = createSuiteSceneServer(moduleSource, {
        ...options,
        sourcePath,
    });
    await withBrowserPage(
        server,
        {
            serverName: "parity server",
            browserArgs: referenceScreenshotBrowserArgs(
                options.hostPage !== undefined,
            ),
            showScrollbars: options.showScrollbars ?? false,
            viewport: { width: 1280, height: 720 },
            pageErrorPrefix: "Reference page error",
            consoleErrorPrefix: "Reference console error",
        },
        async (page, origin) => {
            await waitForSceneReady(
                page,
                origin,
                captureTimeSeconds !== undefined,
                options.search,
                options.independentEngines === undefined
                    ? options.fixedAnimationFrame
                    : undefined,
                options.settle,
            );
            if (options.independentEngines !== undefined) {
                await page.evaluate(waitForCapturedEngines, 60_000);
            }
            mkdirSync(resolve(referencePath, ".."), { recursive: true });
            await screenshotScenePage(page, referencePath, options);
        },
    );
}

/**
 * A scene page's screenshot at `path`: the whole page, or with
 * `BBLITE_CAPTURE_UI=0` its canvases alone. The golden and the instrumented
 * capture both take it, so they cannot disagree about what it contains.
 *
 * Canvas-only hides every element (hidden ancestors keep their layout) and
 * keeps the engine canvases visible without their focus outline, which is
 * retained UI rather than a canvas pixel; the rules outrank the page's own.
 * A host page or independent engines keep every engine canvas at its
 * authored position over black, as the native canvas-only frame does; any
 * other canvas is UI there. Otherwise the primary canvas is shot alone. A
 * scene whose
 * frame depends on DOM the port does not reproduce (a control that must be
 * clicked first) is out of scope -- see docs/fidelity.md.
 */
export async function screenshotScenePage(
    page: Page,
    path: string,
    options: Pick<SuiteCaptureOptions, "hostPage" | "independentEngines">,
): Promise<void> {
    if (captureUiEnabled()) {
        await page.screenshot({ path });
        return;
    }
    const everyCanvas =
        options.hostPage !== undefined ||
        options.independentEngines !== undefined;
    const primary = `#${HOST_PRIMARY_CANVAS_ID}`;
    await page.addStyleTag({
        content:
            "body *{visibility:hidden!important}canvas{outline:none!important}" +
            (everyCanvas
                ? "html,body{background:#000!important}"
                : `${primary}{visibility:visible!important}`),
    });
    if (everyCanvas) {
        await page.evaluate((key) => {
            const engines: unknown = Reflect.get(window, Symbol.for(key));
            if (!(engines instanceof WeakSet)) {
                throw new Error(
                    "The capture page did not record its engine canvases.",
                );
            }
            for (const canvas of document.querySelectorAll("canvas")) {
                if (engines.has(canvas)) {
                    canvas.style.setProperty(
                        "visibility",
                        "visible",
                        "important",
                    );
                }
            }
        }, engineCanvasRecordKey);
        await page.screenshot({ path });
    } else await page.locator(primary).screenshot({ path });
}
