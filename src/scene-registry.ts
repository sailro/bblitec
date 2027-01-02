import {
    LAB_ROOT,
    LAB_PUBLIC_ROOT,
    pinnedLabPublicUrl,
} from "./pinned-lab-public.js";

/** A canvas dataset state a capture waits on (`SceneParityDefinition.referenceSettle`). */
export interface ReferenceSettle {
    /** The `canvas.dataset` key, camelCase as the program writes it. */
    key: string;
    values: readonly string[];
    settleMilliseconds: number;
}

/**
 * The native run's form of a settle: `BBLITE_CAPTURE_SETTLE` names the
 * canvas attribute, its accepted values and the settle time.
 */
export function referenceSettleEnvironment(
    settle: ReferenceSettle,
): Record<string, string> {
    const attribute = `data-${settle.key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
    return {
        BBLITE_CAPTURE_SETTLE: `${attribute}=${settle.values.join("|")};${settle.settleMilliseconds}`,
    };
}

export interface SceneParityDefinition {
    /** Fixed capture bounds for live measurements; neutrality checks every other pixel exactly. */
    neutralityPartition?: import("./parity.js").ImagePartition;
    reference: { kind: "source"; path: string };
    referenceTimeSeconds?: number;
    referenceAnimationGroups?: string[];
    /**
     * Freeze the browser RAF scheduler on this exact positive frame and derive
     * the native screenshot gate from it. Live application shaders must use
     * this instead of a wall-clock settle.
     */
    referenceFrame?: number;
    /**
     * Capture once the primary canvas has held one of `values` in its
     * `dataset[key]` for `settleMilliseconds`, instead of on a frozen frame:
     * an application whose content arrives over the network reaches the same
     * state at a different frame on every run. Both captures wait on it.
     */
    referenceSettle?: ReferenceSettle;
    /** Number of independently frozen engine timelines, across any realms. */
    independentEngines?: number;
    /** Capture authored overflow with visible browser scrollbars. */
    referenceScrollbars?: boolean;
    /**
     * The query string the pinned parity spec serves this scene at, when it
     * serves one (`"?seekTime=0"`). The reference page is navigated with it
     * and native measurements receive the same text. Static scenes fold it
     * during generation; runtime Window applications start without a query
     * and use it only during measurements.
     */
    referenceSearch?: string;
    // The native actual lands in `outputDirectory` as
    // `native-{gpu,dawn}.png` — suffixed per backend so an SDL_GPU
    // run and a Dawn run cannot overwrite each other's evidence.
    outputDirectory: string;
    maxFullMad?: number;
    maxForegroundMad?: number;
    // Tighter gates for the Dawn backend where it is structurally
    // closer to the golden than SDL_GPU (per-sample transmission,
    // browser-compiler parity); the shared thresholds above gate
    // SDL_GPU and any scene without an entry here.
    dawnThresholds?: { maxFullMad: number; maxForegroundMad: number };
    /**
     * Gates for the canvas-only lane of a UI-dominated application whose
     * full-page thresholds sit at the platform font-rasterization floor
     * (docs/ui.md): loose enough for a genuine 3D regression of a few
     * tenths MAD to hide under. A canonical parity run of a scene
     * declaring this also measures the `BBLITE_CAPTURE_UI=0` pair into
     * `artifacts/parity-canvas/` — the same artifacts the manual
     * attribution run writes — and gates it. One pair gates both
     * backends, and only declaring scenes pay the extra native run and
     * canvas reference capture.
     */
    canvasThresholds?: { maxFullMad: number; maxForegroundMad: number };
    backgroundColor: [number, number, number];
    backgroundThreshold: number;
    nativeEnvironment?: Record<string, string>;
    // The draw-id and triangle-cluster attribution buffers.
    attribution?: {
        specialization: string;
        drawIds: boolean;
        triangleClusters: boolean;
    };
}

export interface SceneDefinition {
    id: string;
    name: string;
    source: string;
    sourceOrigin?: "bblitec-regression" | "babylon-lite-application";
    output: string;
    title: string;
    buildDirectory: string;
    /** The bundler conditions the program builds under (`babylon-lite-rh` for a right-handed twin). */
    conditions?: readonly string[];
    /**
     * The HTML page hosting `source`, and its site: its markup is the native
     * host and the browser reference is captured from it.
     */
    page?: HostPageProgram;
    /** Root used to serve an ad-hoc source and its relative modules. */
    siteRoot?: string;
    /**
     * An ad-hoc source's public directory (`--public-dir`): root-relative
     * asset URLs resolve beneath it at generation, and a module's reference
     * capture serves it.
     */
    publicDir?: string;
    parity?: SceneParityDefinition;
}

/** Where an ad-hoc source's root-relative URLs resolve (`--site-root`, `--public-dir`). */
export interface AdHocSceneOptions {
    siteRoot?: string;
    publicDir?: string;
}

let adHocSceneOptions: AdHocSceneOptions = {};

/** The site root and public directory every ad-hoc source this process resolves takes. */
export function configureAdHocScenes(options: AdHocSceneOptions): void {
    adHocSceneOptions = options;
}

/**
 * The browser page a scene's reference is captured from, when it has one,
 * and where its URLs resolve: a page outside the repository is served from
 * its site root, and a page's site serves its public directory, an ad-hoc
 * module the deployment's.
 */
export function sceneReferencePage(scene: SceneDefinition): {
    hostPage?: string;
    siteRoot?: string;
    publicDir?: string;
    documentMarkers?: true;
} {
    const page = scene.page?.path;
    const publicDir = scene.page ? scene.page.publicDir : scene.publicDir;
    const sourcePath = relative(resolve("."), resolve(scene.source));
    const outside = sourcePath.startsWith(`..${sep}`) || isAbsolute(sourcePath);
    const siteRoot =
        scene.siteRoot ??
        (scene.page?.root !== undefined || outside
            ? scene.page
                ? hostPageRoot(scene.page)
                : dirname(resolve(scene.source))
            : undefined);
    return {
        ...(page === undefined ? {} : { hostPage: page }),
        ...(scene.page ? { documentMarkers: true as const } : {}),
        ...(siteRoot === undefined ? {} : { siteRoot }),
        ...(publicDir !== undefined ? { publicDir } : {}),
    };
}

/** Whether a scene enables draw-id or triangle-cluster attribution diagnostics. */
export function sceneIdDiagnostics(scene: SceneDefinition): boolean {
    return Boolean(
        scene.parity?.attribution?.drawIds ||
        scene.parity?.attribution?.triangleClusters,
    );
}

/**
 * Registry generation options: what a scene's build compiles with, its
 * host page with the runtime Window's live startup included, its assets on
 * the lab's public URL and its public directory; not its import conditions,
 * which the compiling process builds under (`buildConditionsEnvironment`).
 */
export function registrySceneCompileOptions(
    scene: SceneDefinition,
): CompileOptions {
    const page =
        scene.page &&
        readHostPage({
            ...scene.page,
            ...(scene.page.publicDir === undefined &&
            scene.publicDir !== undefined
                ? { publicDir: scene.publicDir }
                : {}),
        });
    if (page && page.entry !== resolve(scene.source))
        throw new Error(
            `Scene '${scene.id}' page '${scene.page?.path}' loads '${page.entry}', not its source.`,
        );
    return {
        ...(page ? hostPageCompileOptions(page) : {}),
        fileName: resolve(scene.source),
        title: scene.title,
        search: scene.parity?.referenceSearch ?? "",
        initialSearch: "",
        publicUrl: pinnedLabPublicUrl(),
        ...(scene.publicDir === undefined
            ? {}
            : { publicDir: scene.publicDir }),
    };
}

/**
 * A registry entry as written. Every path a scene id implies is optional
 * here and filled in by `withDerivedPaths`, so an entry carries only what
 * is genuinely its own: the id, its name and source, its thresholds, and
 * any real override.
 */
interface SceneInput extends Omit<
    SceneDefinition,
    "output" | "buildDirectory" | "parity"
> {
    output?: string;
    buildDirectory?: string;
    parity?: Omit<SceneParityDefinition, "reference" | "outputDirectory"> & {
        reference?: { kind: "source"; path: string };
        outputDirectory?: string;
    };
}

/** A lab page and its site. */
function labPage(path: string): HostPageProgram {
    return { path, root: LAB_ROOT, publicDir: LAB_PUBLIC_ROOT };
}

/** A lab scene (`lite/<id>.html`), whose module script loads its source. */
function labScene(id: string): Pick<SceneInput, "source" | "page"> {
    return {
        source: `${LAB_ROOT}/lite/src/lite/${id}.ts`,
        page: labPage(`${LAB_ROOT}/lite/${id}.html`),
    };
}

/**
 * A lab demo (`lite/demo-<name>.html`), whose module script loads the lab
 * bundle built from its source; the page loads the source in its place.
 */
function labDemo(name: string): Pick<SceneInput, "source" | "page"> {
    const source = `${LAB_ROOT}/lite/src/demos/${name}.ts`;
    return {
        source,
        page: {
            ...labPage(`${LAB_ROOT}/lite/demo-${name}.html`),
            entry: source,
        },
    };
}

/**
 * The lab loader overlay (`lab/public/loader.js`) fades over 0.4 s from
 * data-ready and leaves at its transitionend: both captures hold past it.
 */
const loaderOverlaySettle: ReferenceSettle = {
    key: "ready",
    values: ["true"],
    settleMilliseconds: 1000,
};

/** The bundler condition a right-handed program builds under (`#coordinate-system`). */
const RIGHT_HANDED_CONDITION = "babylon-lite-rh";

const authoredInputs: readonly SceneInput[] = [
    {
        id: "primitives",
        name: "Primitives",
        source: "examples/primitives.ts",
        title: "Babylon Lite Native",
        buildDirectory: "native/build-sdl",
    },
    {
        id: "scene1",
        name: "Scene 1 - BoomBox PBR",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene1.ts",
        title: "Babylon Lite Native - BoomBox",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
            attribution: {
                specialization:
                    "generated/scene1/upstream/gltf-specialization.json",
                drawIds: true,
                triangleClusters: true,
            },
        },
    },
    {
        id: "scene3",
        name: "Scene 3 - Fog Boxes",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene3.ts",
        title: "Babylon Lite Native - Fog Boxes",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [200, 200, 190],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene6",
        name: "Scene 6 - PBR Gold Sphere",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene6.ts",
        title: "Babylon Lite Native - PBR Gold Sphere",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [53, 53, 82],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene14",
        name: "Scene 14 - Flight Helmet",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene14.ts",
        title: "Babylon Lite Native - Flight Helmet",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [61, 61, 94],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene24",
        name: "Scene 24 - Hill Valley",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene24.ts",
        title: "Babylon Lite Native - Hill Valley",
        parity: {
            maxFullMad: 0.0002,
            maxForegroundMad: 0.0002,
            backgroundColor: [174, 129, 107],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene28",
        name: "Scene 28 - Clearcoat glTF",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene28.ts",
        title: "Babylon Lite Native - Clearcoat glTF",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene29",
        name: "Scene 29 - Sheen Cloth glTF",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene29.ts",
        title: "Babylon Lite Native - Sheen Cloth glTF",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene31",
        name: "Scene 31 - Emissive Strength",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene31.ts",
        title: "Babylon Lite Native - Emissive Strength",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene33",
        name: "Scene 33 - Punctual Lights",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene33.ts",
        title: "Babylon Lite Native - Punctual Lights",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene35",
        name: "Scene 35 - Simple Instancing",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene35.ts",
        title: "Babylon Lite Native - Simple Instancing",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.005,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene231",
        name: "Scene 231 - Standard Material Deform Features",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene231.ts",
        title: "Babylon Lite Native - Standard Material Deform Features",
        parity: {
            referenceSearch: "?seekTime=0.5",
            // The source uploads 30 successive bone poses before freezing.
            nativeEnvironment: {
                BBLITE_SCREENSHOT_FRAME: "60",
                BBLITE_MAX_FRAMES: "61",
            },
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [37, 42, 54],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene216",
        name: "Scene 216 - PBR Fog",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene216.ts",
        title: "Babylon Lite Native - PBR Fog",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [179, 191, 209],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene150",
        name: "Scene 150 - Property Position Animation",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene150.ts",
        title: "Babylon Lite Native - Property Position Animation",
        parity: {
            referenceTimeSeconds: 1,
            referenceAnimationGroups: ["group"],
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene178",
        name: "Scene 178 - Iridescence Abalone",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene178.ts",
        title: "Babylon Lite Native - Iridescence Abalone",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [160, 160, 160],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene210",
        name: "Scene 210 - XMP Metadata Rounded Cube",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene210.ts",
        title: "Babylon Lite Native - XMP Metadata Rounded Cube",
        parity: {
            maxFullMad: 0.05,
            maxForegroundMad: 0.25,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene212",
        name: "Scene 212 - Dispersion Test",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene212.ts",
        title: "Babylon Lite Native - Dispersion Test",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [255, 255, 255],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene243",
        name: "Scene 243 - Morph Stress Test",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene243.ts",
        title: "Babylon Lite Native - Morph Stress Test",
        parity: {
            referenceTimeSeconds: 0.5,
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene246",
        name: "Scene 246 - Simple Skin",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene246.ts",
        title: "Babylon Lite Native - Simple Skin",
        parity: {
            referenceTimeSeconds: 0.5,
            maxFullMad: 0.01,
            maxForegroundMad: 0.01,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene247",
        name: "Scene 247 - Teapots Galore",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene247.ts",
        title: "Babylon Lite Native - Teapots Galore",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene252",
        name: "Scene 252 - Standard Morph Target",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene252.ts",
        title: "Babylon Lite Native - Standard Morph Target",
        parity: {
            maxFullMad: 0.01,
            maxForegroundMad: 0.02,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene254",
        name: "Scene 254 - Animation Sampler Type",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene254.ts",
        title: "Babylon Lite Native - Animation Sampler Type",
        parity: {
            referenceTimeSeconds: 2,
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene255",
        name: "Scene 255 - Animation Skin Type",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene255.ts",
        title: "Babylon Lite Native - Animation Skin Type",
        parity: {
            referenceTimeSeconds: 1,
            maxFullMad: 0.01,
            maxForegroundMad: 0.02,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene258",
        name: "Scene 258 - Interleaved Buffer",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene258.ts",
        title: "Babylon Lite Native - Interleaved Buffer",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene259",
        name: "Scene 259 - Material Texture",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene259.ts",
        title: "Babylon Lite Native - Material Texture",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene265",
        name: "Scene 265 - Environment Test",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene265.ts",
        title: "Babylon Lite Native - Environment Test",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene2",
        name: "Scene 2 - Directional Light Sphere",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene2.ts",
        title: "Babylon Lite Native - Directional Light Sphere",
        parity: {
            maxFullMad: 0.01,
            maxForegroundMad: 0.01,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene7",
        name: "Scene 7 - ChibiRex Default Camera",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene7.ts",
        title: "Babylon Lite Native - ChibiRex Default Camera",
        parity: {
            referenceTimeSeconds: 1,
            // The sky is byte-identical; what is left is the ground, whose
            // root position differs from the pin's by one ULP on two axes,
            // and the foreground's sub-pixel silhouette epsilon.
            maxFullMad: 0.002,
            maxForegroundMad: 0.011,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene8",
        name: "Scene 8 - HDR Glass Sphere",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene8.ts",
        title: "Babylon Lite Native - HDR Glass Sphere",
        parity: {
            maxFullMad: 0.2,
            maxForegroundMad: 0.2,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene5",
        name: "Scene 5 - Alien Morph and Skeleton",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene5.ts",
        title: "Babylon Lite Native - Alien",
        parity: {
            referenceTimeSeconds: 2,
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene10",
        name: "Scene 10 - PBR Rough Sphere",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene10.ts",
        title: "Babylon Lite Native - PBR Rough Sphere",
        parity: {
            maxFullMad: 0.03,
            maxForegroundMad: 0.25,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene12",
        name: "Scene 12 - PBR Shader Balls",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene12.ts",
        title: "Babylon Lite Native - PBR Shader Balls",
        parity: {
            referenceSearch: "?seekTime=0.5",
            maxFullMad: 0.001,
            maxForegroundMad: 0.004,
            backgroundColor: [20, 20, 25],
            backgroundThreshold: 30,
            // The query branch seeks on its tenth before-render callback.
            // Hold native capture until that branch has applied the pose.
            nativeEnvironment: {
                BBLITE_SCREENSHOT_FRAME: "10",
            },
        },
    },
    {
        id: "scene13",
        name: "Scene 13 - PBR Spheres Grid",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene13.ts",
        title: "Babylon Lite Native - PBR Spheres Grid",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
            attribution: {
                specialization:
                    "generated/scene13/upstream/gltf-specialization.json",
                drawIds: true,
                triangleClusters: true,
            },
        },
    },
    {
        id: "scene32",
        name: "Scene 32 - Unlit glTF",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene32.ts",
        title: "Babylon Lite Native - Unlit glTF",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
            attribution: {
                specialization:
                    "generated/scene32/upstream/gltf-specialization.json",
                drawIds: true,
                triangleClusters: true,
            },
        },
    },
    {
        id: "scene159",
        name: "Scene 159 - Shader Flat Color",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene159.ts",
        title: "Babylon Lite Native - Shader Flat Color",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene160",
        name: "Scene 160 - Shader Texture Sampler",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene160.ts",
        title: "Babylon Lite Native - Shader Texture Sampler",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene161",
        name: "Scene 161 - Shader Custom Uniforms",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene161.ts",
        title: "Babylon Lite Native - Shader Custom Uniforms",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene162",
        name: "Scene 162 - Shader Defines",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene162.ts",
        title: "Babylon Lite Native - Shader Defines",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene165",
        name: "Scene 165 - Shader Material Thin Instances",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene165.ts",
        title: "Babylon Lite Native - Shader Material Thin Instances",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene163",
        name: "Scene 163 - Shader Alpha Cutout",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene163.ts",
        title: "Babylon Lite Native - Shader Alpha Cutout",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
            attribution: {
                specialization:
                    "generated/scene163/upstream/gltf-specialization.json",
                drawIds: false,
                triangleClusters: false,
            },
        },
    },
    {
        id: "scene164",
        name: "Scene 164 - Device Loss Recovery",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene164.ts",
        title: "Babylon Lite Native - Device Loss Recovery",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
            nativeEnvironment: {
                BBLITE_INPUT_REPLAY: "Dataset@captured=true",
                BBLITE_SCREENSHOT_FRAME: "50",
            },
        },
    },
    {
        id: "audit-shader-frame-graph",
        name: "Audit - Shader Frame Graph",
        source: "examples/audit-shader-frame-graph.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Shader Frame Graph",
        buildDirectory: "native/build-audit-shader-frame-graph-release",
        parity: {
            reference: {
                kind: "source",
                path: "reference/audit-shader-frame-graph/babylon-lite-golden.png",
            },
            outputDirectory: "artifacts/parity/audit-shader-frame-graph",
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [9, 11, 18],
            backgroundThreshold: 30,
        },
    },
    {
        id: "regression-runtime-sweep",
        name: "Regression - Runtime Sweep",
        source: "examples/regression-runtime-sweep.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Runtime Sweep",
        buildDirectory: "native/build-regression-runtime-sweep-release",
        parity: {
            reference: {
                kind: "source",
                path: "reference/regression-runtime-sweep/babylon-lite-golden.png",
            },
            outputDirectory: "artifacts/parity/regression-runtime-sweep",
            maxFullMad: 0.001,
            maxForegroundMad: 0.004,
            backgroundColor: [5, 6, 13],
            backgroundThreshold: 30,
            // The lattice, the preview count and the spark sweep all stop
            // at frame 24 and readiness is flagged at 32, so both sides
            // capture the same still state.
            nativeEnvironment: {
                BBLITE_SCREENSHOT_FRAME: "36",
            },
        },
    },
    {
        id: "regression-sprite-layer-arms",
        name: "Regression - Sprite Layer Arms",
        source: "examples/regression-sprite-layer-arms.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Sprite Layer Arms",
        buildDirectory: "native/build-regression-sprite-layer-arms-release",
        parity: {
            reference: {
                kind: "source",
                path: "reference/regression-sprite-layer-arms/babylon-lite-golden.png",
            },
            outputDirectory: "artifacts/parity/regression-sprite-layer-arms",
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [13, 15, 26],
            backgroundThreshold: 30,
            // The layer list settles inside the zero-delay timeout the
            // engine drains after frame zero, so anything past frame one
            // captures the same still state on both sides.
            nativeEnvironment: {
                BBLITE_SCREENSHOT_FRAME: "8",
            },
        },
    },
    {
        id: "regression-host-page",
        name: "Regression - Host Page",
        source: "examples/regression-host-page/src/main.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Host Page",
        page: { path: "examples/regression-host-page/page.html" },
        // The foreground isolates the page's text and controls.
        parity: {
            maxFullMad: 0.08,
            maxForegroundMad: 0.5,
            backgroundColor: [35, 40, 30],
            backgroundThreshold: 30,
        },
    },
    {
        id: "regression-page-scene-canvas",
        name: "Regression - Page Scene Canvas",
        source: "examples/regression-page-scene-canvas/src/main.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Page Scene Canvas",
        page: { path: "examples/regression-page-scene-canvas/page.html" },
        // Authored canvas layout, page paint and mixed-font inline text.
        parity: {
            maxFullMad: 0.4,
            maxForegroundMad: 0.5,
            backgroundColor: [47, 74, 58],
            backgroundThreshold: 30,
        },
    },
    {
        id: "regression-page-canvas",
        name: "Regression - Page Canvas",
        source: "examples/regression-page-canvas/src/main.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Page Canvas",
        page: { path: "examples/regression-page-canvas/page.html" },
        // A text scene on a page-authored canvas that does not fill the
        // window, over page chrome the canvas covers and under a label. The
        // canvas matches exactly; the label text is the UI text residual.
        parity: {
            canvasThresholds: { maxFullMad: 0.001, maxForegroundMad: 0.001 },
            maxFullMad: 0.01,
            maxForegroundMad: 0.03,
            backgroundColor: [29, 35, 48],
            backgroundThreshold: 30,
        },
    },
    {
        id: "regression-filter-values",
        name: "Regression - Filter Values",
        source: "examples/regression-filter-values.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Filter Values",
        parity: {
            maxFullMad: 0.5,
            maxForegroundMad: 0.5,
            backgroundColor: [32, 40, 48],
            backgroundThreshold: 30,
        },
    },
    {
        id: "regression-retained-svg",
        name: "Regression - Retained SVG",
        source: "examples/regression-retained-svg.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Retained SVG",
        parity: {
            maxFullMad: 0.1,
            maxForegroundMad: 0.5,
            backgroundColor: [32, 40, 48],
            backgroundThreshold: 30,
            nativeEnvironment: { BBLITE_SCREENSHOT_FRAME: "8" },
        },
    },
    {
        id: "regression-markup-values",
        name: "Regression - Markup Values",
        source: "examples/regression-markup-values.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Markup Values",
        parity: {
            maxFullMad: 0.1,
            maxForegroundMad: 0.5,
            backgroundColor: [32, 40, 48],
            backgroundThreshold: 30,
        },
    },
    {
        id: "regression-grid-placement",
        name: "Regression - Grid Placement",
        source: "examples/regression-grid-placement.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Grid Placement",
        parity: {
            maxFullMad: 0.1,
            maxForegroundMad: 0.5,
            backgroundColor: [32, 40, 48],
            backgroundThreshold: 30,
        },
    },
    {
        id: "regression-instanced-ground",
        name: "Regression - Instanced Ground",
        source: "examples/regression-instanced-ground.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Instanced Ground",
        buildDirectory: "native/build-regression-instanced-ground-release",
        parity: {
            reference: {
                kind: "source",
                path: "reference/regression-instanced-ground/babylon-lite-golden.png",
            },
            outputDirectory: "artifacts/parity/regression-instanced-ground",
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "regression-morph-ground",
        name: "Regression - Morph Storage Ground",
        source: "examples/regression-morph-ground.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Morph Storage Ground",
        buildDirectory: "native/build-regression-morph-ground-release",
        parity: {
            reference: {
                kind: "source",
                path: "reference/regression-morph-ground/babylon-lite-golden.png",
            },
            referenceTimeSeconds: 0.5,
            outputDirectory: "artifacts/parity/regression-morph-ground",
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        // Retires when a corpus scene visibly executes post-creation spot
        // direction, angle and exponent writes. Position and range already
        // have corpus coverage; the remaining writes do not.
        id: "regression-light-setters",
        name: "Regression - Light Vector Setters",
        source: "examples/regression-light-setters.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Light Vector Setters",
        buildDirectory: "native/build-regression-light-setters-release",
        parity: {
            reference: {
                kind: "source",
                path: "reference/regression-light-setters/babylon-lite-golden.png",
            },
            outputDirectory: "artifacts/parity/regression-light-setters",
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        // Retires when a corpus scene names a component path other than
        // `position.x`; none does today, so this is the only thing that
        // measures the rest of the pin's own path surface.
        id: "regression-property-animation-paths",
        name: "Regression - Property Animation Paths",
        source: "examples/regression-property-animation-paths.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Property Animation Paths",
        buildDirectory:
            "native/build-regression-property-animation-paths-release",
        parity: {
            referenceTimeSeconds: 1.3,
            referenceAnimationGroups: ["drifting", "stretching", "turning"],
            reference: {
                kind: "source",
                path: "reference/regression-property-animation-paths/babylon-lite-golden.png",
            },
            outputDirectory:
                "artifacts/parity/regression-property-animation-paths",
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        // Retires when a corpus scene writing both flags compiles: 102, 103
        // and 118 reach the pair, each behind physics or billboard picking.
        id: "regression-mesh-flags",
        name: "Regression - Mesh Visible and Pickable",
        source: "examples/regression-mesh-flags.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Mesh Visible and Pickable",
        buildDirectory: "native/build-regression-mesh-flags-release",
        parity: {
            // The pick runs on the setTimeout-0 continuation, which
            // `finish_frame` drains at the END of a frame -- after that
            // frame's capture check. So frame 0 can be captured before the
            // drain this scene registers exists, and the pick's marker never
            // reaches the picture. Holding the native capture past the
            // continuation is what makes the gate deterministic rather than
            // a race it wins most of the time.
            nativeEnvironment: {
                BBLITE_SCREENSHOT_FRAME: "8",
            },
            reference: {
                kind: "source",
                path: "reference/regression-mesh-flags/babylon-lite-golden.png",
            },
            outputDirectory: "artifacts/parity/regression-mesh-flags",
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        // Retires when a corpus scene passes an explicit aggregate geometry
        // option: 106 is the nearest, two contracts behind its first blocker.
        //
        // Every body is given an override that DIFFERS from what its mesh
        // would derive, so a port that accepted the option and dropped it
        // rests the body at a different height -- the one property a
        // substituted solver cannot move, since a resting pose has no phase
        // and a shape rests at its own geometric height. Derived versus
        // written: sphere 1.0 -> 0.5, cylinder 1.0 -> 0.5, capsule
        // 1.0 -> 0.75, box 1.0 -> -0.25. The sixth body carries
        // `setPhysicsBodyPrestepType`, without which it ignores the node
        // writes and rests four units away (x 12.99 against 9).
        //
        // MEASURED 0.047/0.074 on both backends, byte-identical between
        // them -- so the whole residual is solver drift, not a renderer
        // difference: interior MAD 0.000002 at max channel 1 over 581,629
        // px, with 4.718 of it on 9,251 silhouette pixels.
        id: "regression-physics-aggregate-options",
        name: "Regression - Physics Aggregate Options",
        source: "examples/regression-physics-aggregate-options.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Physics Aggregate Options",
        buildDirectory:
            "native/build-regression-physics-aggregate-options-release",
        parity: {
            reference: {
                kind: "source",
                path: "reference/regression-physics-aggregate-options/babylon-lite-golden.png",
            },
            outputDirectory:
                "artifacts/parity/regression-physics-aggregate-options",
            maxFullMad: 0.06,
            maxForegroundMad: 0.1,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
            // The golden is the browser's ordinary settle -- recapturing it
            // is byte-identical, so the pose is deterministic -- and this
            // is what puts the native run at the same one. Without it a
            // registered run free-runs to its own frame and the bodies are
            // measured mid-fall: 2.658 full and 3.998 region, with 29.043 of
            // it on edges, against 0.047/0.074 here. Registration does not
            // supply it the way the ad-hoc path does.
            nativeEnvironment: adHocCaptureEnvironment(),
        },
    },
    {
        // Retires when a corpus scene observes floating origin rather than
        // merely reaching it. Scene 209 does not: its bodies sit at exactly
        // 5e6, a multiple of the interval float32 quantizes to there, and a
        // vertical fall never leaves that grid, so the scene measures the
        // same with the feature removed.
        //
        // A sphere dropped at 5e6 + 0.3 -- an offset float32 cannot hold at
        // that magnitude -- fifteen units above a ground far enough away to
        // seed its own region, with a capture radius of 10 so the fall
        // crosses the 20% margin and migrates into the ground's region,
        // leaving its launch region reclaimed.
        //
        // MEASURED 0.000/0.000 on both backends (0.0002/0.0004 raw), 99.98%
        // of region pixels exact, byte-identical between them. Removing the
        // mechanism costs 1.911/3.491 at max 223: the body rests at raw
        // world 5000000.5 rather than 5000000.3, snapped 0.2 units in x and
        // z by the float32 grid.
        id: "regression-physics-floating-origin",
        name: "Regression - Physics Floating Origin",
        source: "examples/regression-physics-floating-origin.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Physics Floating Origin",
        buildDirectory:
            "native/build-regression-physics-floating-origin-release",
        parity: {
            reference: {
                kind: "source",
                path: "reference/regression-physics-floating-origin/babylon-lite-golden.png",
            },
            outputDirectory:
                "artifacts/parity/regression-physics-floating-origin",
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
            nativeEnvironment: adHocCaptureEnvironment(),
        },
    },
    {
        // Retires when a corpus scene writing a material property over
        // `scene.meshes` compiles: 166 and 179 both do, each behind the
        // clustered light container.
        id: "regression-material-falloff",
        name: "Regression - Material Falloff Write",
        source: "examples/regression-material-falloff.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Material Falloff Write",
        buildDirectory: "native/build-regression-material-falloff-release",
        parity: {
            reference: {
                kind: "source",
                path: "reference/regression-material-falloff/babylon-lite-golden.png",
            },
            outputDirectory: "artifacts/parity/regression-material-falloff",
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "regression-opacity-alpha-write",
        name: "Regression - Opacity Alpha Write",
        source: "examples/regression-opacity-alpha-write.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Opacity Alpha Write",
        buildDirectory: "native/build-regression-opacity-alpha-write-release",
        parity: {
            reference: {
                kind: "source",
                path: "reference/regression-opacity-alpha-write/babylon-lite-golden.png",
            },
            outputDirectory: "artifacts/parity/regression-opacity-alpha-write",
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "regression-blend-alpha-write",
        name: "Regression - Blend Alpha Write",
        source: "examples/regression-blend-alpha-write.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Blend Alpha Write",
        buildDirectory: "native/build-regression-blend-alpha-write-release",
        parity: {
            reference: {
                kind: "source",
                path: "reference/regression-blend-alpha-write/babylon-lite-golden.png",
            },
            outputDirectory: "artifacts/parity/regression-blend-alpha-write",
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        // An effect pass blended over its render target with the blend state
        // a selection halo writes.
        id: "regression-effect-blend",
        name: "Regression - Effect Blend",
        source: "examples/regression-effect-blend.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Effect Blend",
        buildDirectory: "native/build-regression-effect-blend-release",
        parity: {
            reference: {
                kind: "source",
                path: "reference/regression-effect-blend/babylon-lite-golden.png",
            },
            outputDirectory: "artifacts/parity/regression-effect-blend",
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        // Run-time option values and the native paths they reach: created
        // PBR normal maps on tangent and cotangent meshes, a PCF directional
        // map sized at run time with the unread normalBias, a typed-array
        // shader uniform and a glTF loaded from fetched bytes.
        id: "regression-runtime-options",
        name: "Regression - Runtime Options",
        source: "examples/regression-runtime-options.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Runtime Options",
        buildDirectory: "native/build-regression-runtime-options-release",
        parity: {
            reference: {
                kind: "source",
                path: "reference/regression-runtime-options/babylon-lite-golden.png",
            },
            outputDirectory: "artifacts/parity/regression-runtime-options",
            maxFullMad: 0.01,
            maxForegroundMad: 0.01,
            backgroundColor: [13, 15, 23],
            backgroundThreshold: 30,
        },
    },
    {
        // Engine calls and computed source shapes: render-bundle
        // invalidation, ArcRotate sensibility writes, a shader stage composed
        // from a module constant run at generation and a cache-mode fetch.
        id: "regression-engine-calls",
        name: "Regression - Engine Calls",
        source: "examples/regression-engine-calls.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Engine Calls",
        buildDirectory: "native/build-regression-engine-calls-release",
        parity: {
            reference: {
                kind: "source",
                path: "reference/regression-engine-calls/babylon-lite-golden.png",
            },
            outputDirectory: "artifacts/parity/regression-engine-calls",
            maxFullMad: 0.01,
            maxForegroundMad: 0.01,
            backgroundColor: [15, 18, 26],
            backgroundThreshold: 30,
        },
    },
    {
        // Views redefining their ShaderMaterial's stages, uniforms and blend,
        // and the size of an instanced mesh's GPU buffer read back.
        id: "regression-material-view",
        name: "Regression - Material View",
        source: "examples/regression-material-view.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Material View",
        buildDirectory: "native/build-regression-material-view-release",
        parity: {
            reference: {
                kind: "source",
                path: "reference/regression-material-view/babylon-lite-golden.png",
            },
            outputDirectory: "artifacts/parity/regression-material-view",
            maxFullMad: 0.01,
            maxForegroundMad: 0.01,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
            // The pool's buffer exists once a frame uploaded it.
            nativeEnvironment: {
                BBLITE_SCREENSHOT_FRAME: "2",
            },
        },
    },
    {
        id: "regression-scene-replacement",
        name: "Regression - Scene Replacement",
        source: "examples/regression-scene-replacement.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Scene Replacement",
        buildDirectory: "native/build-regression-scene-replacement-release",
        parity: {
            reference: {
                kind: "source",
                path: "reference/regression-scene-replacement/babylon-lite-golden.png",
            },
            outputDirectory: "artifacts/parity/regression-scene-replacement",
            maxFullMad: 0.01,
            maxForegroundMad: 0.01,
            backgroundColor: [0, 102, 26],
            backgroundThreshold: 30,
            // The second scene draws once the first one is disposed.
            nativeEnvironment: {
                BBLITE_SCREENSHOT_FRAME: "20",
            },
        },
    },
    {
        id: "regression-scene-shared-target",
        name: "Regression - Scene Shared Target",
        source: "examples/regression-scene-shared-target.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Scene Shared Target",
        buildDirectory: "native/build-regression-scene-shared-target-release",
        parity: {
            reference: {
                kind: "source",
                path: "reference/regression-scene-shared-target/babylon-lite-golden.png",
            },
            outputDirectory: "artifacts/parity/regression-scene-shared-target",
            maxFullMad: 0.01,
            maxForegroundMad: 0.01,
            backgroundColor: [0, 102, 26],
            backgroundThreshold: 30,
            // The second scene draws once the first one is disposed.
            nativeEnvironment: {
                BBLITE_SCREENSHOT_FRAME: "20",
            },
        },
    },
    {
        id: "regression-no-camera-floating-origin",
        name: "Regression - No Camera Floating Origin",
        source: "examples/regression-no-camera-floating-origin.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - No Camera Floating Origin",
        buildDirectory:
            "native/build-regression-no-camera-floating-origin-release",
        parity: {
            reference: {
                kind: "source",
                path: "reference/regression-no-camera-floating-origin/babylon-lite-golden.png",
            },
            outputDirectory:
                "artifacts/parity/regression-no-camera-floating-origin",
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        // updateTexture2DFromPixels regions, full-texture and defaulted
        // writes on shader, Standard and billboard custom-shader textures;
        // writes from the frame callback land before that frame's draws.
        id: "regression-texture-region-writes",
        name: "Regression - Texture Region Writes",
        source: "examples/regression-texture-region-writes.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Texture Region Writes",
        parity: {
            // The cursor texels move every frame, so both sides capture
            // one fixed frame's writes.
            referenceFrame: 12,
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [13, 15, 23],
            backgroundThreshold: 30,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        // Textures loaded from bytes the scene holds, through object URLs:
        // a KTX2 and a PNG member of a fetched zip archive the scene
        // inflates, and a whole fetched KTX2 file.
        id: "regression-archive-textures",
        name: "Regression - Archive Textures",
        source: "examples/regression-archive-textures.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Archive Textures",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [13, 15, 23],
            backgroundThreshold: 30,
            // The fetches make the scene a Window realm: the capture
            // counts engine frames.
            nativeEnvironment: adHocCaptureEnvironment(),
        },
    },
    {
        // Scene 218's VAT shark posed by one setVatTime write after
        // attachVat, with no handle update.
        id: "regression-vat-time",
        name: "Regression - VAT Time",
        source: "examples/regression-vat-time.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - VAT Time",
        parity: {
            // The glTF's first animation group plays from load on its own
            // clock: one fixed frame pins it on both sides.
            referenceFrame: 12,
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [36, 36, 41],
            backgroundThreshold: 30,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        // Two 4x4 checker targets magnified through a shader material: the
        // texture's own bilinear sampler on the left, a nearest one written
        // to `texture.sampler` on the right.
        id: "regression-render-target-sampler",
        name: "Regression - Render Target Sampler",
        source: "examples/regression-render-target-sampler.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Render Target Sampler",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [26, 26, 38],
            backgroundThreshold: 30,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        // A VAT bake's texture bound by hand: two bit-equal payloads share
        // one texture, and a shader material reads it in both stages through
        // a Texture2D built from its GPU parts.
        id: "regression-vat-bone-texture",
        name: "Regression - VAT Bone Texture",
        source: "examples/regression-vat-bone-texture.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - VAT Bone Texture",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [26, 38, 26],
            backgroundThreshold: 30,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        // Shader materials a factory composes from run-time options (a
        // boolean, an optional boolean, an optional object): compiled once
        // per outcome and selected at run time.
        id: "regression-case-split-options",
        name: "Regression - Case Split Options",
        source: "examples/regression-case-split-options.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Case Split Options",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [26, 26, 38],
            backgroundThreshold: 30,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        // Shader materials a factory composes from the members of an options
        // record its caller names (a boolean, a key only some rows write, a
        // nested boolean): compiled once per outcome, selected at run time,
        // then written by uniform name.
        id: "regression-member-selected-material",
        name: "Regression - Member Selected Material",
        source: "examples/regression-member-selected-material.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Member Selected Material",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [26, 26, 38],
            backgroundThreshold: 30,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        // A discard a uniform decides: the opaque materials draw SDL_GPU's
        // fragment without it, the faded ones the whole fragment.
        id: "regression-uniform-discard",
        name: "Regression - Uniform Discard",
        source: "examples/regression-uniform-discard.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Uniform Discard",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [26, 26, 38],
            backgroundThreshold: 30,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        // Scene 214 with enableCsmStaticCache: quiet casters demote into
        // the static cache, and a caster moved every frame stays dynamic
        // and draws over the copied cache layers.
        id: "regression-csm-static-cache",
        name: "Regression - CSM Static Cache",
        source: "examples/regression-csm-static-cache.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - CSM Static Cache",
        parity: {
            // Past the refit that demotes casters quiet for 120 frames; the
            // mover's position is a function of the frame.
            referenceFrame: 240,
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [127, 153, 191],
            backgroundThreshold: 30,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        // The static cache's coverage refit over a stabilized generator
        // with a world-space bias: the camera and the light move every
        // frame, so cascades leaving coverage re-render beside a drift
        // refit spread over frames.
        id: "regression-csm-coverage",
        name: "Regression - CSM Coverage Refit",
        source: "examples/regression-csm-coverage.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - CSM Coverage Refit",
        parity: {
            // Past the first demotion; the camera, the light and the mover
            // are functions of the frame.
            referenceFrame: 240,
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [127, 153, 191],
            backgroundThreshold: 30,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        // An explicit render task's raw transmission grab (colour and
        // depth) sampled by a transmissive shader-material quad.
        id: "regression-render-task-transmission",
        name: "Regression - Render Task Transmission",
        source: "examples/regression-render-task-transmission.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Render Task Transmission",
        parity: {
            // The grab textures exist once the task has run, and the frame
            // callback re-binds them: one fixed frame pins both sides.
            referenceFrame: 12,
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        // setMeshOpacity from a frame callback: crossings of 1 in the scene's
        // pass, and two explicit tasks, one retained and one refreshed.
        id: "regression-mesh-opacity-runtime",
        name: "Regression - Mesh Opacity at Run Time",
        source: "examples/regression-mesh-opacity-runtime.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Mesh Opacity at Run Time",
        parity: {
            // The writes land at frames 3 and 6; one fixed frame past both
            // pins either side.
            referenceFrame: 12,
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            // The scene clears to (0.1, 0.11, 0.16): 26, 28, 41 in 8-bit.
            backgroundColor: [26, 28, 41],
            backgroundThreshold: 30,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        // Faded meshes in a geometry renderer task's colour and albedo.
        id: "regression-mesh-opacity-geometry",
        name: "Regression - Mesh Opacity in a Geometry Task",
        source: "examples/regression-mesh-opacity-geometry.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Mesh Opacity in a Geometry Task",
        parity: {
            // One plane crosses back to 1 at frame 3.
            referenceFrame: 12,
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            // The scene clears to (0.12, 0.12, 0.18): 31, 31, 46 in 8-bit.
            backgroundColor: [31, 31, 46],
            backgroundThreshold: 30,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        // Material-point velocity of moving, skinned and morphed PBR meshes.
        id: "regression-geometry-velocity",
        name: "Regression - Geometry Velocity",
        source: "examples/regression-geometry-velocity.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Geometry Velocity",
        parity: {
            // The box slides and the beams bend and swell every frame. Five
            // pixels of the velocity lanes differ by one level on both
            // backends, which agree exactly: the x60 scale lifts the
            // half-float rounding of the shader's float evaluation.
            referenceFrame: 40,
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            // Zero velocity shows as (0.5, 0.5, 0): 128, 128, 0 in 8-bit.
            backgroundColor: [128, 128, 0],
            backgroundThreshold: 8,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        // Material-point velocity of moving, skinned and morphed Standard
        // meshes beside a moving PBR box in one task.
        id: "regression-geometry-velocity-standard",
        name: "Regression - Standard Geometry Velocity",
        source: "examples/regression-geometry-velocity-standard.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Standard Geometry Velocity",
        parity: {
            referenceFrame: 40,
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            // Zero velocity shows as (0.5, 0.5, 0): 128, 128, 0 in 8-bit.
            backgroundColor: [128, 128, 0],
            backgroundThreshold: 8,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        // Standard velocity whose deformation feature the task preload loads.
        id: "regression-geometry-velocity-preload",
        name: "Regression - Geometry Velocity Preload",
        source: "examples/regression-geometry-velocity-preload.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Geometry Velocity Preload",
        parity: {
            referenceFrame: 40,
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            // Zero velocity shows as (0.5, 0.5, 0): 128, 128, 0 in 8-bit.
            backgroundColor: [128, 128, 0],
            backgroundThreshold: 8,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        // Faded meshes in the scene's transmission pass.
        id: "regression-mesh-opacity-transmission",
        name: "Regression - Mesh Opacity with Transmission",
        source: "examples/regression-mesh-opacity-transmission.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Mesh Opacity with Transmission",
        parity: {
            // One plane crosses back to 1 at frame 3.
            referenceFrame: 12,
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        id: "scene168",
        name: "Scene 168 - Mirrored Double-Sided Winding",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene168.ts",
        title: "Babylon Lite Native - Mirrored Double-Sided Winding",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [13, 15, 23],
            backgroundThreshold: 30,
            attribution: {
                specialization:
                    "generated/scene168/upstream/gltf-specialization.json",
                drawIds: true,
                triangleClusters: true,
            },
        },
    },
    {
        id: "scene176",
        name: "Scene 176 - Mosquito In Amber",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene176.ts",
        title: "Babylon Lite Native - Mosquito In Amber",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
            attribution: {
                specialization:
                    "generated/scene176/upstream/gltf-specialization.json",
                drawIds: true,
                triangleClusters: true,
            },
        },
    },
    {
        id: "scene213",
        name: "Scene 213 - Grid Material Ordering",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene213.ts",
        title: "Babylon Lite Native - Grid Material Ordering",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.02,
            backgroundColor: [20, 20, 28],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene151",
        name: "Scene 151 - Property Transform Animation",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene151.ts",
        title: "Babylon Lite Native - Property Transform Animation",
        parity: {
            referenceTimeSeconds: 0.5,
            referenceAnimationGroups: ["group"],
            maxFullMad: 0.05,
            maxForegroundMad: 0.2,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene154",
        name: "Scene 154 - STEP Time Animation",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene154.ts",
        title: "Babylon Lite Native - STEP Time Animation",
        parity: {
            referenceTimeSeconds: 0.75,
            referenceAnimationGroups: ["linearGroup", "stepGroup"],
            maxFullMad: 0.05,
            maxForegroundMad: 0.2,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene152",
        name: "Scene 152 - Managed Animation Groups",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene152.ts",
        title: "Babylon Lite Native - Managed Animation Groups",
        parity: {
            referenceTimeSeconds: 1,
            // The scene's own manager drives both a glTF clip and a
            // camera property clip, and each group converts the pinned
            // pose through its own frame rate.
            referenceAnimationGroups: [
                "cameraGroup",
                "...(shark.animationGroups ?? [])",
            ],
            // Same shark, same pose, same residual as scene 11: the
            // skinned pose, measured 0.010/0.281 on both backends with
            // the two agreeing to one LSB, and minimal exactly at this
            // seek (0.069 at 0.98 s, 0.067 at 1.02 s), so the clock is
            // right and the difference is the palette.
            maxFullMad: 0.02,
            maxForegroundMad: 0.3,
            backgroundColor: [36, 36, 36],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene153",
        name: "Scene 153 - Autonomous Canvas Animation",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene153.ts",
        title: "Babylon Lite Native - Autonomous Canvas Animation",
        parity: {
            // The authored query seeks the plain-data target before drawing.
            referenceSearch: "?seekTime=1",
            nativeEnvironment: {
                BBLITE_SCREENSHOT_FRAME: "2",
                BBLITE_MAX_FRAMES: "3",
                BBLITE_FRAME_DELTA_MS: "16",
            },
            maxFullMad: 0.001,
            maxForegroundMad: 0.1,
            backgroundColor: [31, 36, 51],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene157",
        name: "Scene 157 - Weighted Skeleton Blending",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene157.ts",
        title: "Babylon Lite Native - Weighted Skeleton Blending",
        parity: {
            referenceTimeSeconds: 0.5,
            referenceAnimationGroups: ["walk", "run"],
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene158",
        name: "Scene 158 - Additive Pose Blending",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene158.ts",
        title: "Babylon Lite Native - Additive Pose Blending",
        parity: {
            // The scene's own `?seekTime=` branch freezes it: both groups
            // are written and paused, so the folded branch IS the pose on
            // both sides and no time seek is registered.
            referenceSearch: "?seekTime=1.25",
            maxFullMad: 0.001,
            maxForegroundMad: 0.004,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene155",
        name: "Scene 155 - Weighted Property Blending",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene155.ts",
        title: "Babylon Lite Native - Weighted Property Blending",
        parity: {
            referenceTimeSeconds: 0.5,
            referenceAnimationGroups: ["positiveGroup", "negativeGroup"],
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene156",
        name: "Scene 156 - Manual Cross-Fade Animation",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene156.ts",
        title: "Babylon Lite Native - Manual Cross-Fade Animation",
        parity: {
            // The scene's own query branch advances the manager through the
            // fade and pauses both groups at the requested deterministic pose.
            referenceSearch: "?seekTime=1.25",
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene240",
        name: "Scene 240 - Animated Triangle",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene240.ts",
        title: "Babylon Lite Native - Animated Triangle",
        parity: {
            referenceTimeSeconds: 0.5,
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene241",
        name: "Scene 241 - Animation Pointer UVs",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene241.ts",
        title: "Babylon Lite Native - Animation Pointer UVs",
        parity: {
            referenceSearch: "?seekTime=2",
            // The source seeks and pauses its groups on callback ten.
            nativeEnvironment: { BBLITE_SCREENSHOT_FRAME: "10" },
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene250",
        name: "Scene 250 - VirtualCity Cameras",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene250.ts",
        title: "Babylon Lite Native - VirtualCity Cameras",
        parity: {
            // The scene seeks itself: at its tenth frame it reads
            // `?seekTime=5` — the pin's own parity query — multiplies by
            // 60, and goToFrame-freezes every group on both sides. The
            // native run needs to reach that frame, so the capture is
            // taken at frame 10.
            referenceSearch: "?seekTime=5",
            nativeEnvironment: {
                BBLITE_SCREENSHOT_FRAME: "10",
            },
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene170",
        name: "Scene 170 - Navigation Crowd",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene170.ts",
        title: "Babylon Lite Native - Navigation Crowd",
        parity: {
            // Byte-identical on both backends: the navmesh, the crowd's
            // own placement snap and the debug overlay all run the same
            // pinned recastnavigation commit, and the scene never steps
            // the crowd — so the agent sits where `addAgent` put it on
            // both sides.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        // Retires when a corpus scene drives a crowd without depending on
        // wall-clock time: 171 and 174 both reach the calls, and both
        // register frozen because their step takes the frame delta.
        id: "regression-nav-crowd",
        name: "Regression - Navigation Crowd Step",
        source: "examples/regression-nav-crowd.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Navigation Crowd Step",
        buildDirectory: "native/build-regression-nav-crowd-release",
        parity: {
            reference: {
                kind: "source",
                path: "reference/regression-nav-crowd/babylon-lite-golden.png",
            },
            outputDirectory: "artifacts/parity/regression-nav-crowd",
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene171",
        name: "Scene 171 - Navigation Crowd Path",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene171.ts",
        title: "Babylon Lite Native - Navigation Crowd Path",
        parity: {
            // The scene's own frozen pose; `regression-nav-crowd` carries
            // why, and measures the crowd this folds away.
            referenceSearch: "?freeze=1",
            // 0.013 / 0.028 on both backends, every region pixel within
            // one count -- scene 175's floor over a wider overlay: the
            // navmesh build runs the same pinned recastnavigation commit
            // on both sides, so the debug triangulation is identical and
            // what is left is the blended overlay's rounding.
            maxFullMad: 0.02,
            maxForegroundMad: 0.03,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene172",
        name: "Scene 172 - Navigation Tile Cache Obstacles",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene172.ts",
        title: "Babylon Lite Native - Navigation Tile Cache Obstacles",
        parity: {
            // The scene's own frozen pose, as 171 and 174 take: without
            // it the agent is mid-walk and the two sides sample the
            // crowd a different number of milliseconds in.
            referenceSearch: "?freeze=1",
            maxFullMad: 0.01,
            maxForegroundMad: 0.03,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene173",
        name: "Scene 173 - Navigation Obstacle Toggle",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene173.ts",
        title: "Babylon Lite Native - Navigation Obstacle Toggle",
        parity: {
            // Frozen for the crowd, as 172 is -- and the freeze also
            // withholds the one-second obstacle toggle, so the pose both
            // sides measure is the pre-toggle navmesh the scene's own
            // header names as its reference.
            referenceSearch: "?freeze=1",
            maxFullMad: 0.01,
            maxForegroundMad: 0.03,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        // Retires when a corpus scene removes an obstacle without depending
        // on wall-clock time: 173 reaches `removeObstacle` and the nullable
        // handle it holds one in, but only inside the branch its own
        // `?freeze=1` pose folds away.
        id: "regression-nav-obstacles",
        name: "Regression - Navigation Obstacle Removal",
        source: "examples/regression-nav-obstacles.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Navigation Obstacle Removal",
        buildDirectory: "native/build-regression-nav-obstacles-release",
        parity: {
            reference: {
                kind: "source",
                path:
                    "reference/regression-nav-obstacles/" +
                    "babylon-lite-golden.png",
            },
            outputDirectory: "artifacts/parity/regression-nav-obstacles",
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene174",
        name: "Scene 174 - Navigation Off-Mesh Connections",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene174.ts",
        title: "Babylon Lite Native - Navigation Off-Mesh Connections",
        parity: {
            referenceSearch: "?freeze=1",
            // 0.006 / 0.023, the same floor and the same reason as 175.
            maxFullMad: 0.01,
            maxForegroundMad: 0.03,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene175",
        name: "Scene 175 - Navigation Raycast",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene175.ts",
        title: "Babylon Lite Native - Navigation Raycast",
        parity: {
            // Measured 0.006 / 0.023 on both backends, every region
            // pixel within one count: the navmesh build runs the same
            // pinned recastnavigation commit on both sides, so the
            // debug overlay triangulates identically and the residual
            // is the blended overlay's rounding floor.
            maxFullMad: 0.01,
            maxForegroundMad: 0.03,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "regression-track-clamp",
        name: "Regression - glTF Track Clamp",
        source: "examples/regression-track-clamp.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - glTF Track Clamp",
        buildDirectory: "native/build-regression-track-clamp-release",
        parity: {
            reference: {
                kind: "source",
                path: "reference/regression-track-clamp/babylon-lite-golden.png",
            },
            referenceTimeSeconds: 3,
            outputDirectory: "artifacts/parity/regression-track-clamp",
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [9, 11, 18],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene110",
        name: "Scene 110 - Render Target Diffuse Texture",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene110.ts",
        title: "Babylon Lite Native - Render Target Diffuse Texture",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene120",
        name: "Scene 120 - Gaussian Splatting",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene120.ts",
        title: "Babylon Lite Native - Gaussian Splatting",
        // Both backends measure the published values; the recorded
        // threshold is kept as evidence.
        parity: {
            maxFullMad: 0.03,
            maxForegroundMad: 0.08,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene121",
        name: "Scene 121 - Gaussian Splatting Data Updates",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene121.ts",
        title: "Babylon Lite Native - Gaussian Splatting Data Updates",
        parity: {
            // No query or seek: the source updates 30,000 rows after its first
            // sort. At frame 181 both backends measure below 0.001 full and
            // 0.007 foreground MAD. The input checker also compares every
            // retained byte at first ready, canonical, idle and orbit frames.
            nativeEnvironment: adHocCaptureEnvironment(),
            maxFullMad: 0.005,
            maxForegroundMad: 0.05,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene122",
        name: "Scene 122 - Gaussian Splatting SOG",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene122.ts",
        title: "Babylon Lite Native - Gaussian Splatting SOG",
        // The pin's third splat entry point, executed at generation: the
        // ZIP container, the WebP planes and the half turn about X it
        // writes on the cloud it attached. The same cloud scene 123
        // packages, byte for byte the same 25,159,456 B of rows and
        // 35,380,485 B of spherical harmonics at degree 3.
        //
        // The pinned decode is `createImageBitmap` -> `drawImage` ->
        // `getImageData`, so the reference is the browser's decode,
        // premultiplication and all, and the loader runs in the same
        // Chromium the golden is captured from.
        //
        // From artifacts/parity/scene122/report-{gpu,dawn}.json:
        //   SDL_GPU  full 0.0007414641, region 0.0007312409, max 2
        //   Dawn     full 0.0006933594, region 0.0006828143, max 2
        // 921,595 of 921,600 pixels within one count on both, over an
        // 894,826-px mask. Thresholds match scene 123's: same cloud, same
        // family multisample band.
        //
        // The gate OBSERVES the SOG arm rather than merely reaching it:
        // emitting a zero rotation in place of the observed one measures
        // 48.006 MAD at max 227, with 0.00% of region pixels exact.
        parity: {
            maxFullMad: 0.003,
            maxForegroundMad: 0.007,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene123",
        name: "Scene 123 - Gaussian Splatting SPZ",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene123.ts",
        title: "Babylon Lite Native - Gaussian Splatting SPZ",
        // The pin's second splat entry point, executed at generation: the
        // gzip fork, the module-local parseSpz and the half turn about X
        // it writes on the cloud it attached. 786,233 splats at SH degree
        // 3, covering 99.6% of the frame.
        //
        // From artifacts/parity/scene123/report-{gpu,dawn}.json:
        //   SDL_GPU  full 0.0013154659, region 0.0013167910, max 2,
        //            921,595 of 921,600 pixels within one count
        //   Dawn     full 0.0012905093, region 0.0012920966, max 2,
        //            921,596 within one count
        // over a 917,888-px mask.
        //
        // In the splat family's multisample band: worst run-to-run move
        // 7.6e-4 (SDL_GPU) and 8.6e-4 (Dawn) from
        // artifacts/parity/scene123/stability-*.json, five runs each
        // byte-identical at BBLITE_MSAA=1. The browser's own two
        // consecutive captures differ by 0.0008818, which is where most of
        // the residual comes from -- recompute with compareImages over
        // artifacts/capture/scene123/screenshot.png and the golden.
        //
        // The gate OBSERVES the SPZ arm rather than merely reaching it:
        // neutralizing the rotation the pinned loader writes measures
        // 48.2756 MAD at max 226, with 25 of 921,600 pixels still
        // matching. Artifact:
        // artifacts/parity/scene123/probe-no-spz-rotation/ (taken at an
        // earlier build stamp than the numbers above).
        parity: {
            maxFullMad: 0.003,
            maxForegroundMad: 0.007,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene124",
        name: "Scene 124 - Compressed PLY Gaussian Splatting",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene124.ts",
        title: "Babylon Lite Native - Compressed PLY Gaussian Splatting",
        // The pin's second PLY parser and its SH pipeline end to end:
        // three rgba32uint payload textures the VERTEX stage textureLoads,
        // and the eye position the degree-3 view direction is built from.
        // MEASURED, read back off the reports rather than remembered:
        // full MAD 0.00018482 (SDL_GPU) and 0.00020616 (Dawn); foreground
        // 0.00279 (SDL_GPU) and 0.00311 (Dawn) over a 59,973-px mask; max
        // one byte, within1 100% on both. In the splat family's
        // multisample band: worst run-to-run move 4.2e-5 on SDL_GPU and
        // 1.46e-4 on Dawn, byte-identical at BBLITE_MSAA=1. Headroom
        // follows scene 126's, the family's other edge-wobbling row.
        //
        // The gate OBSERVES the SH arm rather than merely reaching it:
        // zeroing the eye position in the composed shader moves the image
        // 1.9018 MAD at max 167 -- about 9,200x the SDL_GPU residual, and
        // 634x this row's own full-image gate. That probe's artifact is
        // artifacts/capture/scene124/probe-variants/.
        parity: {
            maxFullMad: 0.003,
            maxForegroundMad: 0.007,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene125",
        name: "Scene 125 - Gaussian Splat Transform Bake",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene125.ts",
        title: "Babylon Lite Native - Gaussian Splat Transform Bake",
        // Both backends measure 0.000/0.000. What is left is the
        // multisampled splat band the other clouds carry: SDL_GPU peaks at
        // one more byte than Dawn, and the two backends differ from each
        // other by the same max as each differs from the golden, which puts
        // it on the GPU side rather than in the bake.
        parity: {
            maxFullMad: 0.01,
            maxForegroundMad: 0.01,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene126",
        name: "Scene 126 - Gaussian Splat Shader Plugin",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene126.ts",
        title: "Babylon Lite Native - Gaussian Splat Shader Plugin",
        // Not bit-stable from run to run, and the widest of the four scenes
        // that are not: `stability` measures the Dawn foreground alternating
        // between 0.001 and 0.005 across consecutive runs at 4x and every
        // run byte-identical at one sample, so the mover is multisampling
        // (SDL_GPU wobbles too, at 0.000081). The thresholds clear the band
        // rather than the median, because a gate that fails on the coin flip
        // measures nothing; `scene-neutrality.ts` carries the measurement.
        parity: {
            maxFullMad: 0.003,
            maxForegroundMad: 0.007,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene127",
        name: "Scene 127 - Gaussian Splat Linear Depth",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene127.ts",
        title: "Babylon Lite Native - Gaussian Splat Linear Depth",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [255, 255, 255],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene128",
        name: "Scene 128 - Gaussian Splat Alpha-Blended Depth",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene128.ts",
        title: "Babylon Lite Native - Gaussian Splat Alpha-Blended Depth",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [255, 255, 255],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene129",
        name: "Scene 129 - Gaussian Splat GPU Picking",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene129.ts",
        title: "Babylon Lite Native - Gaussian Splat GPU Picking",
        parity: {
            maxFullMad: 0.002,
            maxForegroundMad: 0.005,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene113",
        name: "Scene 113 - Picking Precision",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene113.ts",
        title: "Babylon Lite Native - Picking Precision",
        parity: {
            // The pin's detailed pipeline end to end: the third rgba32uint
            // attachment, the primitive index, and the CPU barycentric
            // solve that places both markers. MEASURED 0.000/0.000 on both
            // backends, byte-identical to the golden and to each other,
            // and bit-stable across repeated runs -- so 0.001 is the
            // smallest value the report prints rather than headroom.
            //
            // The gate is not vacuous: a pick that misses takes
            // `placeMarkers`' miss arm and parks both markers at y = -4,
            // off-frame, which is 2,713 pixels. An 11%-wrong pick point
            // measured 0.291 full MAD while a since-fixed dangling
            // reference was live -- 290x this threshold.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene114",
        name: "Scene 114 - Morph and Skeleton Picking",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene114.ts",
        title: "Babylon Lite Native - Morph and Skeleton Picking",
        parity: {
            // The unchanged source settles four actual picks before capture.
            // Both backends match the browser exactly at first ready and at
            // the canonical and later idle frames; no seek or query is used.
            nativeEnvironment: adHocCaptureEnvironment(),
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [37, 42, 54],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene115",
        name: "Scene 115 - Alien Picking at Frame 100",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene115.ts",
        title: "Babylon Lite Native - Alien Picking at Frame 100",
        parity: {
            // The query the pinned spec serves. MEASURED inert -- the two
            // generated trees differ only in the folded `getSeekFrame`
            // expression and both fold to exactly 100 -- but it is the pose
            // the golden is captured under, so it is declared.
            referenceSearch: "?seekTime=1.6666666666666667",
            // MEASURED 0.000/0.000 on both backends (full MAD 3.6e-7,
            // 921599 of 921600 pixels exact), byte-identical between them
            // and bit-stable over three runs, so 0.001 is the smallest
            // value the report prints rather than headroom.
            //
            // The gate OBSERVES the deform pick, not just reaches it, and
            // each of these was measured on this scene: a bind-pose raster
            // is 0.684 full / 12.520 region, the rest point un-baked
            // through a matrix the buffer never carried is 0.844 / 9.621,
            // and dropping the promise wait so the pick runs before the
            // seek is 0.866 / 9.748. All are hundreds of times this gate.
            // A miss parks both markers at y = -100, off-frame.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene116",
        name: "Scene 116 - No-Color Depth Views",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene116.ts",
        title: "Babylon Lite Native - No-Color Depth Views",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene117",
        name: "Scene 117 - 2D Sprite Picking",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene117.ts",
        title: "Babylon Lite Native - 2D Sprite Picking",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [18, 20, 31],
            backgroundThreshold: 30,
            // The post-start continuation applies the CPU pick after native
            // frame zero. Let that callback register its bounded settle gate
            // before capture becomes eligible.
            nativeEnvironment: {
                BBLITE_SCREENSHOT_FRAME: "1",
            },
        },
    },
    {
        id: "scene145",
        name: "Scene 145 - Standard Geometry Outputs",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene145.ts",
        title: "Babylon Lite Native - Standard Geometry Outputs",
        parity: {
            maxFullMad: 0.05,
            maxForegroundMad: 0.05,
            dawnThresholds: { maxFullMad: 0.02, maxForegroundMad: 0.02 },
            backgroundColor: [255, 255, 255],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene146",
        name: "Scene 146 - PBR Geometry Outputs",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene146.ts",
        title: "Babylon Lite Native - PBR Geometry Outputs",
        parity: {
            maxFullMad: 0.002,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene248",
        name: "Scene 248 - Texture Settings",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene248.ts",
        title: "Babylon Lite Native - Texture Settings",
        parity: {
            maxFullMad: 0.01,
            maxForegroundMad: 0.02,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
            attribution: {
                specialization:
                    "generated/scene248/upstream/gltf-specialization.json",
                drawIds: true,
                triangleClusters: true,
            },
        },
    },
    {
        id: "scene245",
        name: "Scene 245 - Recursive Skeletons",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene245.ts",
        title: "Babylon Lite Native - Recursive Skeletons",
        parity: {
            referenceTimeSeconds: 1,
            maxFullMad: 0.01,
            maxForegroundMad: 0.01,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene249",
        name: "Scene 249 - Vertex Alpha Clip",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene249.ts",
        title: "Babylon Lite Native - Vertex Alpha Clip",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
            attribution: {
                specialization:
                    "generated/scene249/upstream/gltf-specialization.json",
                drawIds: true,
                triangleClusters: true,
            },
        },
    },
    {
        id: "scene257",
        name: "Scene 257 - Node Negative Scale",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene257.ts",
        title: "Babylon Lite Native - Node Negative Scale",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
            attribution: {
                specialization:
                    "generated/scene257/upstream/gltf-specialization.json",
                drawIds: true,
                triangleClusters: true,
            },
        },
    },
    {
        id: "scene266",
        name: "Scene 266 - Negative Scale Spheres",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene266.ts",
        title: "Babylon Lite Native - Negative Scale Spheres",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
            attribution: {
                specialization:
                    "generated/scene266/upstream/gltf-specialization.json",
                drawIds: true,
                triangleClusters: true,
            },
        },
    },
    {
        id: "scene267",
        name: "Scene 267 - Standard Vertex Colors",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene267.ts",
        title: "Babylon Lite Native - Standard Vertex Colors",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [8, 10, 18],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene268",
        name: "Scene 268 - Orthographic Camera",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene268.ts",
        title: "Babylon Lite Native - Orthographic Camera",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [15, 18, 26],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene269",
        name: "Scene 269 - Mirrored Transform Reparenting",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene269.ts",
        title: "Babylon Lite Native - Mirrored Transform Reparenting",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene270",
        name: "Scene 270 - Mirrored Standard Meshes",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene270.ts",
        title: "Babylon Lite Native - Mirrored Standard Meshes",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [38, 41, 56],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene30",
        name: "Scene 30 - Volume Testing",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene30.ts",
        title: "Babylon Lite Native - Volume Testing",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene256",
        name: "Scene 256 - Normal Tangent Test",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene256.ts",
        title: "Babylon Lite Native - Normal Tangent Test",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene260",
        name: "Scene 260 - Triangle Strip Primitive",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene260.ts",
        title: "Babylon Lite Native - Triangle Strip Primitive",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene34",
        name: "Scene 34 - Node Visibility",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene34.ts",
        title: "Babylon Lite Native - Node Visibility",
        parity: {
            // 0.75 s sits strictly inside a STEP interval where the
            // animated cube is hidden, so the golden discriminates both
            // extensions at once: a static read of the pointer target
            // would draw the blue cube, and ignoring KHR_node_visibility
            // would draw the red ones.
            referenceTimeSeconds: 0.75,
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene9",
        name: "Scene 9 - Sponza",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene9.ts",
        title: "Babylon Lite Native - Sponza",
        parity: {
            maxFullMad: 0.35,
            maxForegroundMad: 0.35,
            backgroundColor: [79, 170, 255],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene242",
        name: "Scene 242 - Emissive Fireflies",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene242.ts",
        title: "Babylon Lite Native - Emissive Fireflies",
        parity: {
            // 6.5 s falls between two keys near the emissive peak, so the
            // capture reads an interpolated value on all nine pointer
            // channels rather than a keyframe either side could hit by
            // rounding.
            referenceTimeSeconds: 6.5,
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene23",
        name: "Scene 23 - PBR Anisotropy",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene23.ts",
        title: "Babylon Lite Native - PBR Anisotropy",
        parity: {
            // The pin's own spec serves this scene at `?seekTime=0`, which
            // freezes the animated intensity at one and skips the
            // per-frame writer. Both sides read the same query.
            referenceSearch: "?seekTime=0",
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [53, 53, 82],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene40",
        name: "Scene 40 - Havok Sphere Drop",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene40.ts",
        title: "Babylon Lite Native - Physics Sphere Drop",
        parity: {
            // The pin's own spec (`tests/lite/parity/scenes/
            // scene40-physics.spec.ts`) serves this scene at
            // `?captureFrame=120` and waits for the `captureReady` flag
            // the scene raises when its 120th physics step lands. Both
            // sides read the same query, and both freeze themselves: the
            // browser through `stopEngine` in a zero-delay `setTimeout`,
            // and the native run through the same lowered call.
            referenceSearch: "?captureFrame=120",
            // MEASURED 0.003/0.006 on both backends, against the pinned
            // Havok golden mid-flight after two bounces. The PAL steps
            // Bullet on Havok's own 1/240 s sub-steps and reproduces its
            // speculative landing and next-step rebound, all three measured
            // on the pinned WASM (docs/fidelity.md#physics-contract); the
            // trajectory agrees with Havok's to 0.0004 units at step 120.
            // What remains is the two solvers' arithmetic, so the ceiling
            // still gates this port's own solver rather than an identity.
            maxFullMad: 0.004,
            maxForegroundMad: 0.007,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
            nativeEnvironment: {
                // The scene stops its own engine at step 120, so this only
                // has to name a frame after the freeze: the run reaches it
                // with nothing advancing, captures, and ends. The parity
                // runner derives the frame limit from this, so there is no
                // BBLITE_MAX_FRAMES to set beside it.
                BBLITE_SCREENSHOT_FRAME: "130",
            },
        },
    },
    {
        id: "scene179",
        name: "Scene 179 - Clustered Sponza Lights",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene179.ts",
        title: "Babylon Lite Native - Clustered Sponza Lights",
        parity: {
            // A thousand clustered point lights over Khronos Sponza, binned
            // into 64x64 screen tiles and 16 depth slices every frame. Both
            // backends render it byte-identically to the browser, so the
            // ceilings sit just above zero.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene166",
        name: "Scene 166 - Clustered Sponza Spot Lights",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene166.ts",
        title: "Babylon Lite Native - Clustered Sponza Spot Lights",
        parity: {
            // The spot arm of the same field: each light adds the pin's
            // glTF-style smooth cone on top of the shared range falloff, and
            // the container's stride widens from two texels to three, which
            // is what makes it a different composed fragment.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene100",
        name: "Scene 100 - Havok Collision Event",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene100.ts",
        title: "Babylon Lite Native - Physics Collision Event",
        parity: {
            // Scene 40 plus a registered collision event, and the pin's own
            // spec (`tests/lite/parity/scenes/
            // scene100-physics-collision.spec.ts`) says so: "the collision
            // event is non-visual, so the captured frame is identical to
            // scene 40". It serves the same `?captureFrame=120` and waits on
            // the same `captureReady` flag. This row is what puts the
            // collision surface -- `setPhysicsBodyCollisionEventsEnabled` and
            // an `onPhysicsCollision` handler whose whole body erases -- under
            // a corpus gate rather than only under Racer's.
            referenceSearch: "?captureFrame=120",
            // The golden is byte-identical to scene 40's, which is why the
            // ceiling is: it is the same measurement, and the same
            // solver reasoning -- docs/fidelity.md#physics-contract.
            // The file is kept separate rather than pointed at scene 40's
            // because `parity --recapture-reference` writes through this path,
            // and a shared one would let a scene 100 refresh overwrite scene
            // 40's evidence. `reference/exact-corpus-manifest.json` records
            // both digests, so the identity stays checked.
            maxFullMad: 0.004,
            maxForegroundMad: 0.007,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
            nativeEnvironment: {
                BBLITE_SCREENSHOT_FRAME: "130",
            },
        },
    },
    {
        id: "scene101",
        name: "Scene 101 - Physics Trigger Volume",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene101.ts",
        title: "Babylon Lite Native - Physics Trigger Volume",
        parity: {
            // The pin's own spec serves this scene at `?captureFrame=150`
            // and waits for the `captureReady` flag the scene raises when
            // its 150th physics step lands. Both sides read the same query
            // and both freeze themselves through `stopEngine`; without it
            // the scene never freezes at all.
            referenceSearch: "?captureFrame=150",
            nativeEnvironment: {
                BBLITE_SCREENSHOT_FRAME: "160",
            },
            // MEASURED 0.027/0.178 on both backends, two elastic bounces in;
            // the residual is the fitted rebound rule's error compounding
            // over the flight between bounces
            // (docs/fidelity.md#physics-contract).
            maxFullMad: 0.03,
            maxForegroundMad: 0.19,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene104",
        name: "Scene 104 - Havok Character Controller",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene104.ts",
        title: "Babylon Lite Native - Character Controller",
        parity: {
            referenceSearch: "?captureFrame=35",
            maxFullMad: 0.015,
            maxForegroundMad: 0.014,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
            nativeEnvironment: { BBLITE_SCREENSHOT_FRAME: "50" },
        },
    },
    {
        id: "scene105",
        name: "Scene 105 - Havok Character Moving Platform",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene105.ts",
        title: "Babylon Lite Native - Character Moving Platform",
        parity: {
            referenceSearch: "?captureFrame=55",
            maxFullMad: 0.3,
            maxForegroundMad: 0.23,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
            nativeEnvironment: { BBLITE_SCREENSHOT_FRAME: "75" },
        },
    },
    {
        id: "scene102",
        name: "Scene 102 - Havok Filtered Raycast",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene102.ts",
        title: "Babylon Lite Native - Physics Raycast",
        parity: {
            // The pin's own spec serves this scene at `?captureFrame=5`,
            // which is also what `readCaptureFrame()` falls back to, so
            // the query pins a pose the scene would reach anyway rather
            // than selecting a different one.
            referenceSearch: "?captureFrame=5",
            // MEASURED 0.003 full / 0.125 region on both backends,
            // byte-identical between them, with all fifty differing pixels
            // on the silhouette (background 0.000, interior 0.000, edges
            // 1.060). Upstream's own gate is 0.5.
            //
            // Box-shaped colliders cannot distinguish triangle soup from
            // a convex hull here; scenes 104 and 105 observe that distinction.
            maxFullMad: 0.005,
            maxForegroundMad: 0.15,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
            nativeEnvironment: {
                // The scene stops its own engine at step 5, so this only
                // has to name a frame after the freeze. The parity runner
                // derives the frame limit from it.
                BBLITE_SCREENSHOT_FRAME: "15",
            },
        },
    },
    {
        id: "scene103",
        name: "Scene 103 - Physics Raycast Instance Picking",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene103.ts",
        title: "Babylon Lite Native - Physics Raycast Instance Picking",
        parity: {
            referenceSearch: "?captureFrame=5",
            // The exact automated pose is pixel-exact on both backends.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
            nativeEnvironment: { BBLITE_SCREENSHOT_FRAME: "15" },
        },
    },
    {
        id: "scene290",
        name: "Scene 290 - Havok Thin Instances",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene290.ts",
        title: "Babylon Lite Native - Havok Thin Instances",
        parity: {
            referenceSearch: "?captureFrame=180",
            maxFullMad: 0.5,
            maxForegroundMad: 0.5,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
            nativeEnvironment: { BBLITE_SCREENSHOT_FRAME: "190" },
        },
    },
    {
        id: "scene106",
        name: "Scene 106 - Physics Motion and Prestep Grid",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene106.ts",
        title: "Babylon Lite Native - Physics Motion and Prestep Grid",
        parity: {
            // The pinned scene's own visual contract captures physics step 20.
            referenceSearch: "?captureFrame=20",
            // Both backends measure 0.018 full / 0.098 foreground and
            // render identically; the remaining motion is Bullet/Havok.
            maxFullMad: 0.025,
            maxForegroundMad: 0.12,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
            nativeEnvironment: { BBLITE_SCREENSHOT_FRAME: "30" },
        },
    },
    {
        id: "scene46",
        name: "Scene 46 - Physics Constraints",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene46.ts",
        title: "Babylon Lite Native - Physics Constraints",
        parity: {
            referenceSearch: "?captureFrame=10",
            nativeEnvironment: { BBLITE_SCREENSHOT_FRAME: "20" },
            maxFullMad: 0.002,
            maxForegroundMad: 0.1,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene47",
        name: "Scene 47 - Physics Heightfield",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene47.ts",
        title: "Babylon Lite Native - Physics Heightfield",
        parity: {
            // The pinned spec captures frame 1; the scene stops its own physics.
            referenceSearch: "?captureFrame=1",
            nativeEnvironment: {
                BBLITE_SCREENSHOT_FRAME: "20",
                BBLITE_FRAME_DELTA_MS: "16.666666666666668",
            },
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene48",
        name: "Scene 48 - Physics Centre of Mass",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene48.ts",
        title: "Babylon Lite Native - Physics Centre of Mass",
        parity: {
            // The scene reads `?capture` and freezes itself with
            // `stopEngine` ten physics steps after the kick, so both sides
            // take the same branch and stop at the same pose. Omitting it
            // measures 0.701: the branch is false on both sides and the two
            // runs stop at unrelated frames.
            referenceSearch: "?capture",
            // The kick is a 2000 ms `setTimeout`, so the pose is a
            // wall-clock boundary rather than a frame index and needs the
            // fixed frame clock plus a screenshot past the freeze. A bare
            // frame against a real clock measures 0.930, mid-flight.
            nativeEnvironment: adHocCaptureEnvironment(),
            // MEASURED 0.060 full / 0.098 region on both backends,
            // byte-identical between them, mid-topple. Havok drifts each
            // box up to 0.085 units laterally over the ten kicked steps
            // where Bullet does not: a contact-instant divergence, not
            // settling, and not a renderer-fidelity value
            // (docs/fidelity.md#physics-contract).
            maxFullMad: 0.07,
            maxForegroundMad: 0.11,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene49",
        name: "Scene 49 - Physics Shape Queries",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene49.ts",
        title: "Babylon Lite Native - Physics Shape Queries",
        parity: {
            referenceSearch: "?capture",
            nativeEnvironment: {
                BBLITE_SCREENSHOT_FRAME: "30",
                BBLITE_FRAME_DELTA_MS: "16.666666666666668",
            },
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene272",
        name: "Scene 272 - Runtime Mesh Swap",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene272.ts",
        title: "Babylon Lite Native - Runtime Mesh Swap",
        parity: {
            // MEASURED 0.000/0.000 on both backends, max 0, 100% of
            // pixels exact, and byte-identical between them.
            //
            // What this row observes is the runtime swap: the same scene
            // without it is 3.101 full / 3.906 region at max 204. It does
            // NOT observe the solid-texture source this scene unblocked --
            // the texel is white, and a white texel multiplies neutrally,
            // so removing the diffuse texture entirely still measures
            // 0.000 at max 0. A coloured texel moves the picture 1.578 /
            // 3.210, and we track the browser to 0.000 there; that probe
            // and the compiler's own accepted-source test are what hold
            // the fourth arm.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [13, 15, 23],
            backgroundThreshold: 30,
            // The scene swaps its mesh on frame 20 and raises `ready` on
            // frame 50; the browser golden is the post-swap state. Without
            // this the registered native run free-runs to its own default
            // frame and is measured BEFORE the swap -- 3.101 full and 5.696
            // region, which is precisely the number the same scene gives
            // with the swap deleted. Registration does not supply this the
            // way the ad-hoc path does.
            nativeEnvironment: adHocCaptureEnvironment(),
        },
    },
    {
        id: "scene273",
        name: "Scene 273 - Runtime Material Family",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene273.ts",
        title: "Babylon Lite Native - Runtime Material Family",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [13, 15, 23],
            backgroundThreshold: 30,
            nativeEnvironment: {
                BBLITE_SCREENSHOT_FRAME: "19",
            },
        },
    },
    {
        id: "scene274",
        name: "Scene 274 - Alpha to Coverage",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene274.ts",
        title: "Babylon Lite Native - Alpha to Coverage",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [9, 11, 18],
            backgroundThreshold: 30,
            attribution: {
                specialization:
                    "generated/scene274/upstream/gltf-specialization.json",
                drawIds: false,
                triangleClusters: false,
            },
        },
    },
    {
        id: "scene244",
        name: "Scene 244 - Pot of Coals",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene244.ts",
        title: "Babylon Lite Native - Pot of Coals",
        parity: {
            // Both pointer channels are LINEAR over 0..4 s and neither has a
            // key at 1.0, so the capture reads an interpolated rotation on
            // each: the normal map at t*PI/2 and the volume thickness at
            // 2*PI*(1 - t/4). They rotate in opposite directions, so a single
            // shared material transform cannot produce this frame.
            referenceTimeSeconds: 1.0,
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene37",
        name: "Scene 37 - Sheen Wood Leather Sofa",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene37.ts",
        title: "Babylon Lite Native - Sheen Wood Leather Sofa",
        parity: {
            maxFullMad: 0.002,
            maxForegroundMad: 0.01,
            dawnThresholds: { maxFullMad: 0.002, maxForegroundMad: 0.008 },
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene253",
        name: "Scene 253 - Animate All The Things",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene253.ts",
        title: "Babylon Lite Native - Animate All The Things",
        parity: {
            // Seek 1.0 s reads interpolated values on every family this scene
            // animates at once: node transforms, light colour and cone, and
            // the material factors and extensions.
            referenceTimeSeconds: 1.0,
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene16",
        name: "Scene 16 - Thin Instances",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene16.ts",
        title: "Babylon Lite Native - Thin Instances",
        parity: {
            // Served bare. The scene's own `?culling` arm reaches
            // `enableThinInstanceGpuCulling`, which is not lowered, so the
            // registered pose is the one the pin serves with no query.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene44",
        name: "Scene 44 - Physics Sleeping Towers",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene44.ts",
        title: "Babylon Lite Native - Physics Sleeping Towers",
        parity: {
            // The pin's own spec serves this scene at `?captureAfter=5`,
            // which the scene's `readCaptureAfterFrames` rounds to 300
            // physics steps, one a frame, and where it stops its engine.
            // Both sides capture that frame on the fixed clock, which the
            // 2000 ms `setTimeout` drop follows: the boxes fall on the same
            // physics step.
            referenceSearch: "?captureAfter=5",
            referenceFrame: 300,
            nativeEnvironment: {
                ...fixedCaptureEnvironment(),
                BBLITE_SCREENSHOT_FRAME: "300",
            },
            // At step 300 the towers have landed and the dropped boxes come
            // to rest on them. The ceiling gates this port's own solver
            // rather than agreement with Havok: box-box landings keep
            // Bullet's own restitution (docs/fidelity.md#physics-contract).
            maxFullMad: 0.035,
            maxForegroundMad: 0.2,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene41",
        name: "Scene 41 - Physics Shape Debug Viewer",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene41.ts",
        title: "Babylon Lite Native - Physics Shape Debug Viewer",
        parity: {
            referenceSearch: "?captureFrame=10",
            nativeEnvironment: { BBLITE_SCREENSHOT_FRAME: "20" },
            maxFullMad: 0.3,
            maxForegroundMad: 0.4,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene42",
        name: "Scene 42 - Physics Clone Pre-Step",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene42.ts",
        title: "Babylon Lite Native - Physics Clone Pre-Step",
        parity: {
            // The pin's own spec serves this scene at `?captureFrame=300`;
            // both sides read the same query and both freeze themselves.
            referenceSearch: "?captureFrame=300",
            nativeEnvironment: {
                BBLITE_SCREENSHOT_FRAME: "310",
            },
            // Exact on both backends. The spec's pose is 300 steps, by
            // which everything has come to rest -- so unlike its siblings
            // this physics scene carries no solver residual at all, and
            // its ceiling is an ordinary renderer one.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene45",
        name: "Scene 45 - Physics Collision Filtering",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene45.ts",
        title: "Babylon Lite Native - Physics Collision Filtering",
        parity: {
            // The pin's own spec serves this scene at `?captureAfter=3`,
            // which `readCaptureAfterFrames` rounds to 180 physics steps
            // and where the scene raises `captureReady` and stops its own
            // engine. Both sides read the same query and both freeze.
            referenceSearch: "?captureAfter=3",
            nativeEnvironment: {
                BBLITE_SCREENSHOT_FRAME: "190",
            },
            // MEASURED 0.037/0.070, identical on both backends. At the
            // pin's pose both spheres are half a second into the small
            // hop Havok's restitution gives a 2.4 m/s landing; the residual
            // is the landing edge cases docs/fidelity.md#physics-contract
            // lists, and the gate sits just above it.
            maxFullMad: 0.04,
            maxForegroundMad: 0.08,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene43",
        name: "Scene 43 - Parametric Proximity Path",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene43.ts",
        title: "Babylon Lite Native - Parametric Proximity Path",
        parity: {
            // The scene animates a ball around a 480-frame circle and is
            // only deterministic at a named frame, which its own
            // `?captureFrame=` branch stops the engine on. 120 is the
            // quarter turn; both sides read the same query, so the pose is
            // the scene's own rather than whichever frame a harness
            // happened to reach.
            referenceSearch: "?captureFrame=120",
            // The browser stops itself on that frame; the native driver has
            // to be told to hold its capture until the same one, or it
            // screenshots frame 0 and measures a different quarter turn.
            nativeEnvironment: {
                BBLITE_SCREENSHOT_FRAME: "120",
            },
            maxFullMad: 0.001,
            maxForegroundMad: 0.004,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene38",
        name: "Scene 38 - Mesh Builder Gallery",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene38.ts",
        title: "Babylon Lite Native - Mesh Builders",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene39",
        name: "Scene 39 - Animated Waterfall",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene39.ts",
        title: "Babylon Lite Native - Animated Waterfall",
        parity: {
            referenceTimeSeconds: 1.0,
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene21",
        name: "Scene 21 - PBR Sheen Cloth",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene21.ts",
        title: "Babylon Lite Native - PBR Sheen Cloth",
        parity: {
            // The frame is a photographic HDR skybox behind a cloth, so
            // almost every pixel is foreground and the two figures track each
            // other.
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene19",
        name: "Scene 19 - PBR Clearcoat",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene19.ts",
        title: "Babylon Lite Native - PBR Clearcoat",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene15",
        name: "Scene 15 - Two Spot Lights",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene15.ts",
        title: "Babylon Lite Native - Two Spot Lights",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene50",
        name: "Scene 50 - Sprite Grid",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene50.ts",
        title: "Babylon Lite Native - Sprite Grid",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [18, 20, 31],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene51",
        name: "Scene 51 - Soft-Edged Sprite Grid",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene51.ts",
        title: "Babylon Lite Native - Soft-Edged Sprite Grid",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [18, 20, 31],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene52",
        name: "Scene 52 - HUD on 3D",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene52.ts",
        title: "Babylon Lite Native - HUD on 3D",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene53",
        name: "Scene 53 - Depth-Hosted Sprites",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene53.ts",
        title: "Babylon Lite Native - Depth-Hosted Sprites",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene56",
        name: "Scene 56 - Axis-Locked Billboards",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene56.ts",
        title: "Babylon Lite Native - Axis-Locked Billboards",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [36, 41, 51],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene57",
        name: "Scene 57 - Cutout Billboards",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene57.ts",
        title: "Babylon Lite Native - Cutout Billboards",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [23, 28, 36],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene92",
        name: "Scene 92 - Sprite Custom Shader",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene92.ts",
        title: "Babylon Lite Native - Sprite Custom Shader",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [18, 20, 31],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene93",
        name: "Scene 93 - Sprite Palette Shader",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene93.ts",
        title: "Babylon Lite Native - Sprite Palette Shader",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [13, 15, 23],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene94",
        name: "Scene 94 - Billboard Custom Shader",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene94.ts",
        title: "Babylon Lite Native - Billboard Custom Shader",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [41, 46, 56],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene95",
        name: "Scene 95 - Billboard Palette Shader",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene95.ts",
        title: "Babylon Lite Native - Billboard Palette Shader",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [41, 46, 56],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene96",
        name: "Scene 96 - Sprite UV Scroll",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene96.ts",
        title: "Babylon Lite Native - Sprite UV Scroll",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [13, 15, 23],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene97",
        name: "Scene 97 - Sprite Multiply Blend",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene97.ts",
        title: "Babylon Lite Native - Sprite Multiply Blend",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [209, 204, 219],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene54",
        name: "Scene 54 - Facing Billboards",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene54.ts",
        title: "Babylon Lite Native - Facing Billboards",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [41, 46, 56],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene55",
        name: "Scene 55 - Billboard Field",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene55.ts",
        title: "Babylon Lite Native - Billboard Field",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene98",
        name: "Scene 98 - Billboard Sprites",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene98.ts",
        title: "Babylon Lite Native - Billboard Sprites",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene99",
        name: "Scene 99 - Bone Control",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene99.ts",
        title: "Babylon Lite Native - Bone Control",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene177",
        name: "Scene 177 - Iridescence Sphere",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene177.ts",
        title: "Babylon Lite Native - Iridescence Sphere",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene26",
        name: "Scene 26 - PBR Subsurface",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene26.ts",
        title: "Babylon Lite Native - PBR Subsurface",
        parity: {
            // The pin's parity test freezes the orbit at three seconds by
            // serving this exact query. Compilation folds the same search
            // string, so browser and native both execute updateOrbit once
            // at the identical 180-step pose.
            referenceSearch: "?seekTime=3",
            // Measured 0.000107 / 0.000107 on SDL_GPU and 0.000104 /
            // 0.000104 on Dawn; the two native backends differ by
            // 0.000003 MAD and every cross-backend pixel is within one.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene27",
        name: "Scene 27 - Material Variants",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene27.ts",
        title: "Babylon Lite Native - Material Variants",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.005,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene142",
        name: "Scene 142 - Post-Process Viewports",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene142.ts",
        title: "Babylon Lite Native - Post-Process Viewports",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [31, 59, 107],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene143",
        name: "Scene 143 - Post-Process Chain",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene143.ts",
        title: "Babylon Lite Native - Post-Process Chain",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene261",
        name: "Scene 261 - Temporal Anti-Aliasing",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene261.ts",
        title: "Babylon Lite Native - Temporal Anti-Aliasing",
        parity: {
            // The unchanged source freezes itself after 161 TAA executions.
            // Both renderers match the browser image and retained UBO bits.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [13, 15, 23],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene180",
        name: "Scene 180 - Standalone Text Renderer",
        ...labScene("scene180"),
        title: "Babylon Lite Native - Standalone Text Renderer",
        parity: {
            canvasThresholds: { maxFullMad: 0.001, maxForegroundMad: 0.001 },
            maxFullMad: 0.025,
            maxForegroundMad: 0.49,
            backgroundColor: [13, 15, 23],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene181",
        name: "Scene 181 - Live Text Editor",
        ...labScene("scene181"),
        title: "Babylon Lite Native - Live Text Editor",
        parity: {
            canvasThresholds: { maxFullMad: 0.001, maxForegroundMad: 0.001 },
            maxFullMad: 0.025,
            maxForegroundMad: 0.45,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene275",
        name: "Scene 275 - Text Alpha-to-Coverage",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene275.ts",
        title: "Babylon Lite Native - Text Alpha-to-Coverage",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [9, 11, 18],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene147",
        name: "Scene 147 - Circle of Confusion",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene147.ts",
        title: "Babylon Lite Native - Circle of Confusion",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [255, 255, 255],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene11",
        name: "Scene 11 - Spec-Gloss Shark",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene11.ts",
        title: "Babylon Lite Native - Spec-Gloss Shark",
        parity: {
            // Animated: the swim cycle is pinned to one frame on both sides,
            // or the browser and the native run free-run to different poses.
            referenceTimeSeconds: 1,
            // The residual is the skinned pose, not the material: the
            // composed fragment is byte-identical to the browser's, and
            // `scene -- diff` names two bone-palette matrices the browser
            // never uploaded. Measured at several seeks; one second is where
            // the two agree most closely.
            maxFullMad: 0.02,
            maxForegroundMad: 0.3,
            backgroundColor: [36, 36, 36],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene148",
        name: "Scene 148 - Depth of Field",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene148.ts",
        title: "Babylon Lite Native - Depth of Field",
        parity: {
            maxFullMad: 0.003,
            maxForegroundMad: 0.003,
            backgroundColor: [255, 255, 255],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene149",
        name: "Scene 149 - Node Material Geometry Outputs",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene149.ts",
        title: "Babylon Lite Native - Node Material Geometry Outputs",
        parity: {
            maxFullMad: 0.02,
            maxForegroundMad: 0.02,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 8,
        },
    },
    {
        id: "scene58",
        name: "Scene 58 - Sprite2D Frame Animation",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene58.ts",
        title: "Babylon Lite Native - Sprite2D Animation",
        parity: {
            // The scene's own frozen pose, which its pinned parity spec
            // drives it at: the manager steps on a counted loop of fixed
            // 1/60 s steps, so both sides land on the same frame.
            referenceSearch: "?seekTime=0.72",
            maxFullMad: 0.01,
            maxForegroundMad: 0.03,
            backgroundColor: [18, 23, 31],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene59",
        name: "Scene 59 - Billboard Sprite Frame Animation",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene59.ts",
        title: "Babylon Lite Native - Billboard Sprite Animation",
        parity: {
            referenceSearch: "?seekTime=0.72",
            maxFullMad: 0.01,
            maxForegroundMad: 0.03,
            backgroundColor: [18, 23, 31],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene60",
        name: "Scene 60 - NME Flat Colour",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene60.ts",
        title: "Babylon Lite Native - NME Flat Colour",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene64",
        name: "Scene 64 - NME Morph Targets",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene64.ts",
        title: "Babylon Lite Native - NME Morph Targets",
        parity: {
            referenceSearch: "?freeze=1",
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene61",
        name: "Scene 61 - NME Normal Colour",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene61.ts",
        title: "Babylon Lite Native - NME Normal Colour",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene77",
        name: "Scene 77 - NME Pass-Through Blocks",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene77.ts",
        title: "Babylon Lite Native - NME Pass-Through Blocks",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene78",
        name: "Scene 78 - NME Math Blocks",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene78.ts",
        title: "Babylon Lite Native - NME Math Blocks",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene79",
        name: "Scene 79 - NME Curves and Waves",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene79.ts",
        title: "Babylon Lite Native - NME Curves and Waves",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene80",
        name: "Scene 80 - NME Colour Blocks",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene80.ts",
        title: "Babylon Lite Native - NME Colour Blocks",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene82",
        name: "Scene 82 - NME Procedural Noise",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene82.ts",
        title: "Babylon Lite Native - NME Procedural Noise",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene83",
        name: "Scene 83 - NME Normals",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene83.ts",
        title: "Babylon Lite Native - NME Normals",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene85",
        name: "Scene 85 - NME Matrix Blocks",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene85.ts",
        title: "Babylon Lite Native - NME Matrix Blocks",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [5, 5, 9],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene86",
        name: "Scene 86 - NME Scene and Mesh State",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene86.ts",
        title: "Babylon Lite Native - NME Scene and Mesh State",
        parity: {
            // Byte-exact on both backends: the clip plane's diagonal cut
            // and the three attribute variants a single composed node
            // module draws, keyed off the mesh block's own has-uv,
            // has-tangent and has-colour lanes rather than a per-mesh
            // variant.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [5, 5, 9],
            backgroundThreshold: 8,
        },
    },
    {
        id: "scene88",
        name: "Scene 88 - NME Loop Block",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene88.ts",
        title: "Babylon Lite Native - NME Loop Block",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene89",
        name: "Scene 89 - NME Storage Blocks",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene89.ts",
        title: "Babylon Lite Native - NME Storage Blocks",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene63",
        name: "Scene 63 - NME Directional Light",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene63.ts",
        title: "Babylon Lite Native - NME Directional Light",
        parity: {
            maxFullMad: 0.002,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene67",
        name: "Scene 67 - NME PBR Core",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene67.ts",
        title: "Babylon Lite Native - NME PBR Core",
        parity: {
            maxFullMad: 0.002,
            maxForegroundMad: 0.003,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene68",
        name: "Scene 68 - NME PBR Clearcoat",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene68.ts",
        title: "Babylon Lite Native - NME PBR Clearcoat",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene69",
        name: "Scene 69 - NME PBR Sheen",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene69.ts",
        title: "Babylon Lite Native - NME PBR Sheen",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene70",
        name: "Scene 70 - NME PBR Anisotropy",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene70.ts",
        title: "Babylon Lite Native - NME PBR Anisotropy",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene71",
        name: "Scene 71 - NME PBR Subsurface",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene71.ts",
        title: "Babylon Lite Native - NME PBR Subsurface",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene84",
        name: "Scene 84 - NME Fragment Depth",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene84.ts",
        title: "Babylon Lite Native - NME Fragment Depth",
        parity: {
            maxFullMad: 0.01,
            maxForegroundMad: 0.01,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene62",
        name: "Scene 62 - NME Diffuse Texture",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene62.ts",
        title: "Babylon Lite Native - NME Diffuse Texture",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene81",
        name: "Scene 81 - NME UV Projection",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene81.ts",
        title: "Babylon Lite Native - NME UV Projection",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene87",
        name: "Scene 87 - NME Iridescence and Image Processing",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene87.ts",
        title: "Babylon Lite Native - NME Iridescence",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [4, 4, 6],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene74",
        name: "Scene 74 - Effect Renderer",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene74.ts",
        title: "Babylon Lite Native - Effect Renderer",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            // The effect covers the frame, so the renderer's own clear
            // colour reaches no pixel and the whole image is foreground.
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene75",
        name: "Scene 75 - Effect Render Target",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene75.ts",
        title: "Babylon Lite Native - Effect Render Target",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene76",
        name: "Scene 76 - Effect Texture",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene76.ts",
        title: "Babylon Lite Native - Effect Texture",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene262",
        name: "Scene 262 - NPE Particle Size",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene262.ts",
        title: "Babylon Lite Native - Particle Size",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            // The particle field is drawn over a black clear; every lit
            // pixel is a billboard.
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene263",
        name: "Scene 263 - NPE Particle Gravity",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene263.ts",
        title: "Babylon Lite Native - Particle Gravity",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            // The particle field is drawn over a black clear; every lit
            // pixel is a billboard.
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene264",
        name: "Scene 264 - NPE Particle Sphere Emitter",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene264.ts",
        title: "Babylon Lite Native - Particle Sphere Emitter",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            // The particle field is drawn over a black clear; every lit
            // pixel is a billboard.
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene276",
        name: "Scene 276 - NPE Sprite Sheet Particles",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene276.ts",
        title: "Babylon Lite Native - Particle Sprite Sheet",
        parity: {
            maxFullMad: 0.001,
            // One LSB on 0.31% of the sprite pixels, and only on SDL_GPU:
            // the offline DXC compile rounds where the browser's own
            // compiler does not. Dawn, which runs that compiler, is exact.
            maxForegroundMad: 0.003,
            dawnThresholds: {
                maxFullMad: 0.001,
                maxForegroundMad: 0.001,
            },
            // The particle field is drawn over a black clear; every lit
            // pixel is a billboard.
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene277",
        name: "Scene 277 - NPE Attractor Update",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene277.ts",
        title: "Babylon Lite Native - Particle Attractor",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            // The particle field is drawn over a black clear; every lit
            // pixel is a billboard.
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene280",
        name: "Scene 280 - NPE Flow Map Update",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene280.ts",
        title: "Babylon Lite Native - Particle Flow Map",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            // The particle field is drawn over a black clear; every lit
            // pixel is a billboard.
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene281",
        name: "Scene 281 - NPE Noise Update",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene281.ts",
        title: "Babylon Lite Native - Particle Noise",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            // The particle field is drawn over a black clear; every lit
            // pixel is a billboard.
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene283",
        name: "Scene 283 - NPE Multiply Blend",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene283.ts",
        title: "Babylon Lite Native - Particle Multiply",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            // The warm destination the Multiply pass darkens; a fully
            // transparent texel has to leave it untouched.
            backgroundColor: [166, 115, 64],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene284",
        name: "Scene 284 - NPE MultiplyAdd Blend",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene284.ts",
        title: "Babylon Lite Native - Particle MultiplyAdd",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [166, 115, 64],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene286",
        name: "Scene 286 - ShaderMaterial on Interleaved glTF",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene286.ts",
        title: "Babylon Lite Native - Interleaved ShaderMaterial",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene278",
        name: "Scene 278 - Line System",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene278.ts",
        title: "Babylon Lite Native - Line System",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [6, 9, 17],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene279",
        name: "Scene 279 - Line System Update",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene279.ts",
        title: "Babylon Lite Native - Line System Update",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [5, 6, 13],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene300",
        name: "Scene 300 - Frozen NPE Sprite2D Sheet",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene300.ts",
        title: "Babylon Lite Native - Frozen Particle Sprite2D",
        parity: {
            // The default query freezes the seeded particle buffer while
            // real renderer hooks keep the shared sheet and layer in sync.
            // SDL_GPU differs in 142 pixels by one count; Dawn is byte-exact.
            referenceFrame: 12,
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [4, 2, 9],
            backgroundThreshold: 8,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        id: "scene301",
        name: "Scene 301 - NPE Sprite2D Blend Modes",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene301.ts",
        title: "Babylon Lite Native - Particle Sprite2D",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [166, 115, 64],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene302",
        name: "Scene 302 - NPE Moving Emitter",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene302.ts",
        title: "Babylon Lite Native - NPE Moving Emitter",
        parity: {
            // The authored query advances the seeded moving emitter, then
            // keeps its live provider and billboard registered at zero speed.
            referenceSearch: "?seekTime=2",
            nativeEnvironment: {
                BBLITE_SCREENSHOT_FRAME: "181",
                ...fixedCaptureEnvironment(),
            },
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [2, 3, 6],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene73",
        name: "Scene 73 - Split-Viewport NME Comparison",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene73.ts",
        title: "Babylon Lite Native - Split-Viewport NME Comparison",
        // One wheel twice on one canvas, through two SceneContexts split by
        // camera viewport: the glTF's own PBR clearcoat on the left, a
        // checked-in NME graph on the right in an overlay scene of the left.
        // It reaches the pin's optional NormalizedViewport and the
        // `getEffectiveAspectRatio` half, both lowered from their own pinned
        // bodies and routed through every projection.
        //
        // MEASURED at this registered pose: full 0.003, region 0.012 over a
        // 209,011-px mask, 96.32% of pixels exact and 100% within one count,
        // max 2. The residual is scattered plus-or-minus-one dither spread
        // evenly over both wheels -- neither half is misaligned, which is the
        // failure a split-screen port would actually show.
        //
        // The region number is four times what the same build measures
        // ad-hoc, and the mask is why: this row's black clear and threshold
        // keep 209,011 pixels where an ad-hoc run's default background
        // keeps 894,785, so the same absolute error divides by a quarter of
        // the pixels. Read the registered number, not the ad-hoc one.
        //
        // A viewport lane outside [0, 1] refuses at generation: the pinned
        // render task multiplies the raw fraction by the target extent where
        // the exported resolver clamps first, so the two agree only inside
        // the unit square, and this port emits the clamping one.
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene303",
        name: "Scene 303 - Sprite2D Renderer-Native Y-Sort",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene303.ts",
        title: "Babylon Lite Native - Sprite2D Y-Sort",
        // Three sampled overlap pairs: a first-inserted sprite moved live to
        // a larger Y covers a later canonical one, an equal-Y later insertion
        // wins the stable serial tie, and a +60 bias lifts an earlier sprite
        // above a later neighbour. `enableSprite2DYSort` is the whole opt-in,
        // reached where the pin reaches it -- one lazily-registered null hook
        // that the always-loaded mutation, upload and picking paths ask -- so
        // a layer that never enables it links none of the module and pays two
        // null tests.
        //
        // MEASURED 0.000/0.000 on both backends, max 0, 100% exact, and
        // byte-identical between them, so 0.001 is the smallest value the
        // report prints rather than headroom.
        //
        // The gate OBSERVES the permutation rather than merely reaching it:
        // the same scene with its two Y-sort calls removed, measured against
        // this same golden, is 0.813 full MAD at max 224 -- eight hundred
        // times this row.
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [6, 23, 22],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene304",
        name: "Scene 304 - Calculator KHR_interactivity",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene304.ts",
        title: "Babylon Lite Native - Calculator Interactivity",
        // The Calculator demo's asset under a static camera. The gate
        // OBSERVES the graph's onStart cascade: the display reads "00" and
        // the minus sign is hidden, where the document's own offsets and
        // visibility would show "81" and the sign. The scene's reads of
        // the container's runtimes and its first graph are answered by the
        // asset record's lists; the tap check observes the runtime list
        // through the attach trace. MEASURED 0.001/0.004 on both backends,
        // max 1, and within one count of each other.
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [20, 23, 31],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene187",
        name: "Scene 187 - Subpixel Morphological Anti-Aliasing",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene187.ts",
        title: "Babylon Lite Native - SMAA",
        // The same single-sample render presented twice, raw on the left and
        // through SMAA on the right. Babylon Lite's SMAA carries no Area or
        // Search lookup texture -- it reconstructs coverage analytically and
        // searches in the weight pass -- so the whole filter is three
        // composed WGSL modules and there is no asset to package.
        //
        // MEASURED 0.000/0.000 on both backends, max 0, 100% of pixels
        // exact, and byte-identical between them: the pin's own WGSL
        // deploys verbatim, so 0.01/0.03 is headroom for the dark panel
        // rather than a measured band.
        //
        // The background threshold has to stay small: the lit panel's mean
        // is about (13,14,17) against a (2,3,5) clear, so a wider one takes
        // the subject out of the foreground region. Both MADs read 0.000
        // either way.
        parity: {
            maxFullMad: 0.01,
            maxForegroundMad: 0.03,
            backgroundColor: [2, 3, 5],
            backgroundThreshold: 6,
        },
    },
    {
        id: "scene305",
        name: "Scene 305 - NPE Teleport Graph Plumbing",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene305.ts",
        title: "Babylon Lite Native - NPE Teleport Plumbing",
        // Scene 262's particle field again, with the graph rewritten before
        // the builder walks it: Teleport fan-out, Elbow and Debug compiled
        // away as pass-through, and a Particle-scope LocalVariable around
        // the per-particle size. The normalizer runs where the pin runs it
        // -- executed, not folded, because its output is consumed only by
        // the executed build.
        //
        // MEASURED 0.000/0.000 on both backends, byte-identical between
        // them and against the golden (max 0, 100% exact), so 0.001 is the
        // smallest value the report prints rather than headroom. The scene
        // reads no query string, so its registered pose is its only pose.
        //
        // The gate OBSERVES the normalizer rather than merely reaching it:
        // the Teleport fan-out's signature is ten live particles baked with
        // equal per-particle sizes, which is what the LocalVariable routes,
        // and a graph that skipped normalization walks a different set.
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            // The field is drawn over a black clear; every lit pixel is a
            // billboard.
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene306",
        name: "Scene 306 - External Video Texture",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene306.ts",
        title: "Babylon Lite Native - External Video Texture",
        parity: {
            // MEASURED 0.000/0.000 on both backends, max 0, 100% exact: the
            // baked frame is the browser import's texels, sampled nearest.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [16, 24, 40],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene316",
        name: "Scene 316 - Rect Area Lights PBR",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene316.ts",
        title: "Babylon Lite Native - Rect Area Lights PBR",
        parity: {
            // MEASURED 0.000/0.000 on both backends, max 1.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene317",
        name: "Scene 317 - Rect Area Lights Standard",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene317.ts",
        title: "Babylon Lite Native - Rect Area Lights Standard",
        parity: {
            // MEASURED 0.000/0.000 on both backends, max 1.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene318",
        name: "Scene 318 - Rect Area Light Transforms",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene318.ts",
        title: "Babylon Lite Native - Rect Area Light Transforms",
        parity: {
            // MEASURED 0.000/0.000 on both backends, max 0.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene319",
        name: "Scene 319 - Textured Rect Area Lights Standard",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene319.ts",
        title: "Babylon Lite Native - Textured Rect Area Lights Standard",
        parity: {
            // MEASURED 0.000/0.000 on both backends, max 1.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene320",
        name: "Scene 320 - Textured Rect Area Lights PBR",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene320.ts",
        title: "Babylon Lite Native - Textured Rect Area Lights PBR",
        parity: {
            // MEASURED 0.000/0.000 on both backends, max 0.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene348",
        name: "Scene 348 - Screen-Space Ambient Occlusion",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene348.ts",
        title: "Babylon Lite Native - Screen-Space Ambient Occlusion",
        parity: {
            // The scene stops its own engine on its 144th frame, after a
            // temporal history reset on its 16th, and presents that frame
            // for good: the browser capture waits on the same `ready` the
            // scene then sets, and the native one takes that frame.
            nativeEnvironment: {
                BBLITE_SCREENSHOT_FRAME: "144",
            },
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene349",
        name: "Scene 349 - Parallax Occlusion Mapping",
        ...labScene("scene349"),
        title: "Babylon Lite Native - Parallax Occlusion Mapping",
        parity: {
            referenceSettle: loaderOverlaySettle,
            // MEASURED 0.057/0.293 on both backends: the page header's text
            // rasterization; the canvases match exactly.
            maxFullMad: 0.07,
            maxForegroundMad: 0.31,
            canvasThresholds: { maxFullMad: 0.001, maxForegroundMad: 0.001 },
            // The scene clears to (0.035, 0.045, 0.065): 9, 11, 17 in 8-bit.
            backgroundColor: [9, 11, 17],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene350",
        name: "Scene 350 - Sponza Volumetric Lights",
        ...labScene("scene350"),
        title: "Babylon Lite Native - Sponza Volumetric Lights",
        parity: {
            referenceSearch: "?seekTime=0",
            referenceFrame: 48,
            // MEASURED 0.003/0.003 (UI footer text residual) and 0.001/0.001 canvas-only on both SDL_GPU and Dawn.
            maxFullMad: 0.01,
            maxForegroundMad: 0.01,
            canvasThresholds: { maxFullMad: 0.002, maxForegroundMad: 0.002 },
            // The scene clears to (0, 0, 0).
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene351",
        name: "Scene 351 - Volumetric Fog Atmosphere",
        ...labScene("scene351"),
        title: "Babylon Lite Native - Volumetric Fog Atmosphere",
        parity: {
            referenceFrame: 48,
            // MEASURED 0.000/0.000 (100.00% exact, max=1) on both SDL_GPU and Dawn.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            canvasThresholds: { maxFullMad: 0.001, maxForegroundMad: 0.001 },
            // The scene clears to (0.12, 0.16, 0.24): 31, 41, 61 in 8-bit.
            backgroundColor: [31, 41, 61],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene352",
        name: "Scene 352 - Fog Volumes",
        ...labScene("scene352"),
        title: "Babylon Lite Native - Fog Volumes",
        parity: {
            referenceFrame: 48,
            // MEASURED 0.000/0.000 on both backends, max 1; canvas-only 0.000/0.000.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            canvasThresholds: { maxFullMad: 0.001, maxForegroundMad: 0.001 },
            // The scene clears to (0.14, 0.19, 0.28): 36, 48, 71 in 8-bit.
            backgroundColor: [36, 48, 71],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene354",
        name: "Scene 354 - Mesh Opacity",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene354.ts",
        title: "Babylon Lite Native - Mesh Opacity",
        parity: {
            // MEASURED 0.000/0.000 on both backends, max 1.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            // The scene clears to (0.08, 0.1, 0.14): 20, 26, 36 in 8-bit.
            backgroundColor: [20, 26, 36],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene359",
        name: "Scene 359 - NPE Values and Math",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene359.ts",
        title: "Babylon Lite Native - NPE Values and Math",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene360",
        name: "Scene 360 - glTF Export Shared Buffers",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene360.ts",
        title: "Babylon Lite Native - glTF Export Shared Buffers",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene361",
        name: "Scene 361 - glTF Export Morph Targets",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene361.ts",
        title: "Babylon Lite Native - glTF Export Morph Targets",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene362",
        name: "Scene 362 - glTF Export Rotation Conversion",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene362.ts",
        title: "Babylon Lite Native - glTF Export Rotation Conversion",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene363",
        name: "Scene 363 - glTF Export KHR_texture_transform",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene363.ts",
        title: "Babylon Lite Native - glTF Export KHR_texture_transform",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene364",
        name: "Scene 364 - glTF Export Negative World Matrix",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene364.ts",
        title: "Babylon Lite Native - glTF Export Negative World Matrix",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
            referenceSearch: "?iterations=2",
        },
    },
    {
        id: "scene366",
        name: "Scene 366 - PBR Soft Transparent Shadows",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene366.ts",
        title: "Babylon Lite Native - PBR Soft Transparent Shadows",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [23, 28, 41],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene367",
        name: "Scene 367 - SSAO + TAA",
        ...labScene("scene367"),
        title: "Babylon Lite Native - SSAO + TAA",
        parity: {
            referenceSettle: loaderOverlaySettle,
            // The scene stops its own engine on frame 160 (`accumulationFrames`)
            // and marks itself ready on the next RAF.
            nativeEnvironment: {
                BBLITE_SCREENSHOT_FRAME: "160",
            },
            // The controls bar is measured separately from the converged canvas.
            maxFullMad: 0.35,
            maxForegroundMad: 0.35,
            canvasThresholds: { maxFullMad: 0.001, maxForegroundMad: 0.001 },
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene368",
        name: "Scene 368 - Standard and Node Soft Transparent Shadows",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene368.ts",
        title: "Babylon Lite Native - Standard and Node Soft Transparent Shadows",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [23, 28, 41],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene369",
        name: "Scene 369 - Screen-Space Reflections",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene369.ts",
        title: "Babylon Lite Native - Screen-Space Reflections",
        parity: {
            // MEASURED: Dawn is 0.000/0.000 (100% exact, max=0) on both LH
            // (scene369) and RH (scene370); SDL_GPU is 0.006/0.006 (99.99%
            // exact, interior=0.000, 120 grazing curb-edge pixels).
            maxFullMad: 0.01,
            maxForegroundMad: 0.01,
            dawnThresholds: { maxFullMad: 0.001, maxForegroundMad: 0.001 },
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene371",
        name: "Scene 371 - Volumetric Fog Matrix",
        ...labScene("scene371"),
        title: "Babylon Lite Native - Volumetric Fog Matrix",
        parity: {
            referenceSearch: "?seekTime=0",
            referenceFrame: 48,
            maxFullMad: 0.25,
            maxForegroundMad: 0.25,
            canvasThresholds: { maxFullMad: 0.01, maxForegroundMad: 0.01 },
            // The scene clears to (0.006, 0.007, 0.008).
            backgroundColor: [2, 2, 2],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene372",
        name: "Scene 372 - NPE Lifecycle and Core Updates",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene372.ts",
        title: "Babylon Lite Native - NPE Lifecycle and Core Updates",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene282",
        name: "Scene 282 - Standard UV Transform",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene282.ts",
        title: "Babylon Lite Native - Standard UV Transform",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [9, 11, 18],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene218",
        name: "Scene 218 - VAT Shark",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene218.ts",
        title: "Babylon Lite Native - VAT Shark",
        parity: {
            // The scene freezes only under ?seekTime: with no query the
            // baked clock free-runs and the two sides drift apart. The
            // pin's own spec pins 1.0 -- the integer frame 60, which the
            // bake holds at full precision.
            referenceSearch: "?seekTime=1.0",
            referenceTimeSeconds: 1,
            // Past the scene's own `frameCount === 10` freeze, so the
            // native run reaches the lowered callback that writes the
            // instance parameters rather than screenshotting frame 0 and
            // leaving the pose entirely to the folded-query seek. Both
            // sides then hold the same instance texture at capture. The
            // measurement is the same either way; this is what makes it
            // evidence about the emitted freeze.
            nativeEnvironment: {
                BBLITE_SCREENSHOT_FRAME: "12",
            },
            // Scene 11's residual, because a baked row IS the live palette:
            // a baked pose reproduces the live one rather than approximating
            // it, so the shark's skinned residual carries over unchanged.
            maxFullMad: 0.02,
            maxForegroundMad: 0.3,
            backgroundColor: [36, 36, 41],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene219",
        name: "Scene 219 - Instanced VAT Shark",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene219.ts",
        title: "Babylon Lite Native - Instanced VAT Shark",
        parity: {
            // One identity thin instance, so the instanced VAT path
            // computes instance * mesh.world * skin and lands on scene
            // 218's pose exactly -- measured bit-identical on both backends.
            referenceSearch: "?seekTime=1.0",
            referenceTimeSeconds: 1,
            // Past the scene's own `frameCount === 10` freeze, so the
            // native run reaches the lowered callback that writes the
            // instance parameters rather than screenshotting frame 0 and
            // leaving the pose entirely to the folded-query seek. Both
            // sides then hold the same instance texture at capture. The
            // measurement is the same either way; this is what makes it
            // evidence about the emitted freeze.
            nativeEnvironment: {
                BBLITE_SCREENSHOT_FRAME: "12",
            },
            maxFullMad: 0.02,
            maxForegroundMad: 0.3,
            backgroundColor: [36, 36, 41],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene220",
        name: "Scene 220 - Quantized Duck",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene220.ts",
        title: "Babylon Lite Native - Quantized Duck",
        parity: {
            maxFullMad: 0.002,
            maxForegroundMad: 0.003,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene221",
        name: "Scene 221 - Pointer Drags",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene221.ts",
        title: "Babylon Lite Native - Pointer Drags",
        parity: {
            // The editing half of the display-gizmo family: four widgets on
            // one utility layer, each following its own cube. Exact on both
            // backends, which is what says the pinned lookAt and
            // setDirection quaternions, the per-widget scale ratio and the
            // double-sided plane card all agree with the browser.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene222",
        name: "Scene 222 - Composite Gizmos",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene222.ts",
        title: "Babylon Lite Native - Composite Gizmos",
        parity: {
            // The family's composites: a position, a rotation and a scale
            // gizmo on one utility layer, each attached to a cube under a
            // rotated parent and each in local-coordinate mode -- so the
            // still frame measures the follow's SECOND arm, which
            // re-orients every widget from the attached node's world
            // matrix. Removing that arm moves the scene to 0.669/1.169,
            // which is what says the gate is not vacuous.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene223",
        name: "Scene 223 - Camera And Light Gizmos",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene223.ts",
        title: "Babylon Lite Native - Camera And Light Gizmos",
        parity: {
            // The display-gizmo family's gate: a utility layer (an overlay
            // scene of the main scene), one widget per light type, and a
            // camera gizmo whose frustum is sized from its subject. Exact
            // on both backends, which is what says the overlay's own depth
            // clear, its own light set and every quaternion the pinned
            // math produces all agree with the browser.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene224",
        name: "Scene 224 - Bounding Box Gizmo",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene224.ts",
        title: "Babylon Lite Native - Bounding Box Gizmo",
        parity: {
            // The display-gizmo family's last widget and its only cage: 55
            // handles laid out every frame from the attached transform
            // node's world rotation and the bounds of its five parented
            // cubes in the frame that rotation removes. Exact on both
            // backends, which is what says the pinned layout, the
            // rotation-removed bounds walk over the main scene's own
            // meshes, and the zero-alpha body box all agree with the
            // browser. No referenceSearch: the scene's `?nocam` branch is
            // false here, so `attachControl` is reached and folds, and the
            // native demo keeps its orbit.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene225",
        name: "Scene 225 - Geospatial Camera",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene225.ts",
        title: "Babylon Lite Native - Geospatial Camera",
        parity: {
            // The globe-orbit camera at a pinned centre/yaw/pitch/radius.
            // Six pixels of the 921600 differ by one level and nothing
            // else does, on both backends, which is what says the pinned
            // orientation recompute -- normalizeRadians, the limit clamps,
            // the pole clamp, the tangent basis, the yaw/pitch lookAt and
            // the derived up and position -- agrees with the browser to
            // the last stored float.
            //
            // No referenceSearch: the scene reads no query and freezes
            // nothing. The controls attach but every input arm refuses, and
            // the pin's own integrator moves the camera by nothing at zero
            // input, so the registered pose is the scene's only pose.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [5, 5, 13],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene211",
        name: "Scene 211 - BrainStem Meshopt",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene211.ts",
        title: "Babylon Lite Native - BrainStem Meshopt",
        parity: {
            referenceSearch: "?seekTime=0.5",
            // The scene applies its deterministic pose on its tenth
            // before-render callback, so native capture must reach it too.
            nativeEnvironment: {
                BBLITE_SCREENSHOT_FRAME: "10",
            },
            // Measured 0.000064 / 0.001888 on both backends, whose
            // captures are byte-identical. The residual is confined to
            // the skinned silhouette's antialiased edge.
            maxFullMad: 0.001,
            maxForegroundMad: 0.003,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene229",
        name: "Scene 229 - Triangle Without Indices",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene229.ts",
        title: "Babylon Lite Native - Triangle Without Indices",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene230",
        name: "Scene 230 - Bent Normals",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene230.ts",
        title: "Babylon Lite Native - Bent Normals",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [31, 31, 31],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene25",
        name: "Scene 25 - KTX Compressed Texture",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene25.ts",
        title: "Babylon Lite Native - KTX Compressed Texture",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene36",
        name: "Scene 36 - Basis Universal Texture",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene36.ts",
        title: "Babylon Lite Native - Basis Universal Texture",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene251",
        name: "Scene 251 - Animation Group Mask",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene251.ts",
        title: "Babylon Lite Native - Animation Group Mask",
        parity: {
            // The scene poses itself: it stops every clip, masks the walk's
            // lower body, and calls goToFrame with the engine so the stopped
            // group's controller still ticks. Nothing free-runs, so the gate
            // needs no seek of its own.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene18",
        name: "Scene 18 - PCF Spotlight Shadows",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene18.ts",
        title: "Babylon Lite Native - PCF Spotlight Shadows",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene4",
        name: "Scene 4 - ESM Directional and PCF Spot Shadows",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene4.ts",
        title: "Babylon Lite Native - Shadows",
        parity: {
            maxFullMad: 0.3,
            maxForegroundMad: 0.3,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene203",
        name: "Scene 203 - Floating Origin Spot Light",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene203.ts",
        title: "Babylon Lite Native - Large World Spot",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [13, 13, 20],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene205",
        name: "Scene 205 - Floating Origin Facing Billboards",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene205.ts",
        title: "Babylon Lite Native - Large World Billboards",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [41, 46, 56],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene204",
        name: "Scene 204 - Floating Origin Thin Instances",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene204.ts",
        title: "Babylon Lite Native - Large World Thin Instances",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [13, 13, 20],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene206",
        name: "Scene 206 - Floating Origin Cutout Billboards",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene206.ts",
        title: "Babylon Lite Native - Large World Cutout Billboards",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [23, 28, 36],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene207",
        name: "Scene 207 - Floating Origin Directional Shadows",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene207.ts",
        title: "Babylon Lite Native - Large World Directional Shadows",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [13, 13, 20],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene200",
        name: "Scene 200 - High-Precision Matrix Off",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene200.ts",
        title: "Babylon Lite Native - HPM Jitter",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [13, 13, 20],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene201",
        name: "Scene 201 - High-Precision Matrix On",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene201.ts",
        title: "Babylon Lite Native - HPM Jitter",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [13, 13, 20],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene202",
        name: "Scene 202 - Floating Origin Point Light",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene202.ts",
        title: "Babylon Lite Native - Large World Rendering",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [13, 13, 20],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene209",
        name: "Scene 209 - Floating Origin Havok Physics",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene209.ts",
        title: "Babylon Lite Native - Floating Origin Physics",
        parity: {
            // MEASURED 0.000/0.000 full and region on both backends at the
            // frame below, max channel difference 1 over the whole image,
            // 100% of region pixels exact, byte-identical between backends.
            //
            // The pose is the whole measurement here. At the ad-hoc default
            // (frame 181) this reads 1.862/2.544, and that is PHASE, not
            // error: the browser screenshots three seconds after its own
            // settle, and the native sphere is still on its fourth bounce
            // there -- `scene -- diff` shows every native uniform agreeing
            // exactly with the browser's.
            //
            // This row does not observe floating origin either. The scene's
            // drop is precision-degenerate: both bodies sit at exactly
            // 5e6, a multiple of the interval float32 quantizes to at that
            // magnitude, and a purely vertical fall never leaves that grid,
            // so removing the feature also measures 0.000.
            // `examples/regression-physics-floating-origin.ts` carries the
            // mechanism, where removing it costs 1.911/3.491.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
            nativeEnvironment: {
                ...fixedCaptureEnvironment(),
                // The scene raises `ready` after 30 settled frames, which
                // the native run reaches at about 290; the browser harness
                // then waits its three seconds. Both sides are AT REST by
                // their capture, so any frame past ~320 gives the same
                // picture and this one is not a knife edge.
                BBLITE_SCREENSHOT_FRAME: "470",
            },
        },
    },
    {
        id: "scene65",
        name: "Scene 65 - Node Material Shadow Receiver",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene65.ts",
        title: "Babylon Lite Native - Node Material Shadows",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene141",
        name: "Scene 141 - Node, Standard and PBR ESM Casters",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene141.ts",
        title: "Babylon Lite Native - Mixed ESM Casters",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene22",
        name: "Scene 22 - PBR Shadow Receiver",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene22.ts",
        title: "Babylon Lite Native - PBR Shadows",
        parity: {
            maxFullMad: 0.3,
            maxForegroundMad: 0.3,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "regression-gltf-sparse",
        name: "Regression - glTF Sparse Accessors",
        source: "examples/regression-gltf-sparse.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - glTF Sparse Accessors",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [13, 15, 23],
            backgroundThreshold: 30,
        },
    },
    {
        id: "regression-gltf-uv-sets",
        name: "Regression - glTF UV Sets",
        source: "examples/regression-gltf-uv-sets.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - glTF UV Sets",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [13, 15, 23],
            backgroundThreshold: 30,
        },
    },
    {
        id: "regression-gltf-topology",
        name: "Regression - glTF Primitive Topology",
        source: "examples/regression-gltf-topology.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - glTF Primitive Topology",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [10, 13, 20],
            backgroundThreshold: 30,
        },
    },
    {
        // Standard, Shader and Node materials on plain and mirrored,
        // back-culling and double-sided glTF cubes: each family winds the
        // loader's mark as its folded pipeline descriptor states.
        id: "regression-gltf-material-winding",
        name: "Regression - glTF Material Winding",
        source: "examples/regression-gltf-material-winding.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - glTF Material Winding",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            // The scene clears to (0.1, 0.11, 0.16): 26, 28, 41 in 8-bit.
            backgroundColor: [26, 28, 41],
            backgroundThreshold: 30,
        },
    },
    {
        id: "regression-gltf-material-winding-right-handed",
        name: "Regression - glTF Material Winding (Right-Handed)",
        source: "examples/regression-gltf-material-winding.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - glTF Material Winding (Right-Handed)",
        conditions: [RIGHT_HANDED_CONDITION],
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            // The scene clears to (0.1, 0.11, 0.16): 26, 28, 41 in 8-bit.
            backgroundColor: [26, 28, 41],
            backgroundThreshold: 30,
        },
    },
    {
        // A right-handed ShaderMaterial on a mirrored procedural mesh under
        // the mirrored-mesh opt-in, which keeps its winding mark live.
        id: "regression-right-handed-shader-winding",
        name: "Regression - Right-Handed Shader Winding",
        source: "examples/regression-right-handed-shader-winding.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Right-Handed Shader Winding",
        conditions: [RIGHT_HANDED_CONDITION],
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            // The scene clears to (0.1, 0.11, 0.16): 26, 28, 41 in 8-bit.
            backgroundColor: [26, 28, 41],
            backgroundThreshold: 30,
        },
    },
    {
        id: "regression-gltf-step-animation",
        name: "Regression - glTF STEP Animation",
        source: "examples/regression-gltf-step-animation.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - glTF STEP Animation",
        parity: {
            // Inside the second STEP span, where a LINEAR reading would be
            // halfway to the third key rather than holding the second.
            referenceTimeSeconds: 0.75,
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [10, 13, 20],
            backgroundThreshold: 30,
        },
    },
    {
        id: "regression-device-recovery-scenes",
        name: "Regression - Device Recovery Scenes",
        source: "examples/regression-device-recovery-scenes.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Device Recovery Scenes",
        parity: {
            // The browser reference is the frame before the forced loss;
            // the native capture is a frame after both scenes recovered.
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [20, 23, 36],
            backgroundThreshold: 30,
            nativeEnvironment: {
                BBLITE_INPUT_REPLAY: "Dataset@captured=true",
                BBLITE_SCREENSHOT_FRAME: "50",
            },
        },
    },
    {
        id: "regression-overlay-swapchain-tasks",
        name: "Regression - Overlay Over Swapchain Tasks",
        source: "examples/regression-overlay-swapchain-tasks.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Overlay Over Swapchain Tasks",
        parity: {
            // At MSAA the overlay composites into the root task that
            // resolves into the swapchain, after the post-process that
            // rewrote half of it.
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [26, 31, 51],
            backgroundThreshold: 30,
        },
    },
    {
        id: "regression-overlay-post-process",
        name: "Regression - Overlay Over Post-Process",
        source: "examples/regression-overlay-post-process.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Overlay Over Post-Process",
        parity: {
            // At MSAA no root render task reaches the swapchain, so the
            // overlay is skipped.
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [29, 29, 29],
            backgroundThreshold: 30,
        },
    },
    {
        id: "regression-overlay-post-process-single-sample",
        name: "Regression - Overlay Over Post-Process, One Sample",
        source: "examples/regression-overlay-post-process-single-sample.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Overlay Over Post-Process, One Sample",
        parity: {
            // At one sample the overlay loads the swapchain the root's
            // post-process wrote.
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [29, 29, 29],
            backgroundThreshold: 30,
        },
    },
    {
        id: "regression-overlay-gpu-timing",
        name: "Regression - Overlay Under GPU Task Timing",
        source: "examples/regression-overlay-gpu-timing.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Overlay Under GPU Task Timing",
        parity: {
            // The overlay's own scene task composites into the root's.
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [26, 31, 51],
            backgroundThreshold: 30,
        },
    },
    {
        id: "regression-two-ssr",
        name: "Regression - Two Reflecting Scenes",
        source: "examples/regression-two-ssr.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Two Reflecting Scenes",
        parity: {
            // Two scenes run geometry, reflection and mip-chain tasks in one
            // frame, each half through its own; the residual is on box edges.
            maxFullMad: 0.05,
            maxForegroundMad: 0.07,
            backgroundColor: [43, 52, 71],
            backgroundThreshold: 30,
        },
    },
    {
        // A layered scene over another, a spot light and its cookie in each:
        // a scene's cookies light its own half only.
        id: "regression-cookies",
        name: "Regression - Two Scenes With Cookies",
        source: "examples/regression-cookies.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Two Scenes With Cookies",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [26, 26, 51],
            backgroundThreshold: 10,
        },
    },
    {
        id: "regression-splat-scenes",
        name: "Regression - Gaussian Clouds in Layered Scenes",
        source: "examples/regression-splat-scenes.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Gaussian Clouds in Layered Scenes",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 10,
        },
    },
    {
        // A loaded container removed from a running scene, and the scene's
        // lists and clear colour read back.
        id: "regression-container-removal",
        name: "Regression - Container Removal",
        source: "examples/regression-container-removal.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Container Removal",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 64, 102],
            backgroundThreshold: 10,
        },
    },
    {
        id: "regression-layered-environments",
        name: "Regression - Environments in Layered Scenes",
        source: "examples/regression-layered-environments.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Environments in Layered Scenes",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [26, 31, 51],
            backgroundThreshold: 10,
        },
    },
    {
        id: "regression-environment-after-registration",
        name: "Regression - Environment Loaded After Registration",
        source: "examples/regression-environment-after-registration.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Environment Loaded After Registration",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [26, 31, 51],
            backgroundThreshold: 10,
        },
    },
    {
        id: "regression-environment-after-start",
        name: "Regression - Environment Loaded After the Engine Starts",
        source: "examples/regression-environment-after-start.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Environment Loaded After the Engine Starts",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [26, 31, 51],
            backgroundThreshold: 10,
        },
    },
    {
        id: "regression-environment-rebuilds",
        name: "Regression - Material Rebuilds Under a Replaced Environment",
        source: "examples/regression-environment-rebuilds.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Material Rebuilds Under a Replaced Environment",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [26, 31, 51],
            backgroundThreshold: 10,
        },
    },
    {
        id: "regression-background-loads",
        name: "Regression - Backgrounds of Several Loads",
        source: "examples/regression-background-loads.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Backgrounds of Several Loads",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [26, 31, 51],
            backgroundThreshold: 10,
        },
    },
    {
        id: "regression-late-fog",
        name: "Regression - Fog Set After Registration",
        source: "examples/regression-late-fog.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Fog Set After Registration",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [26, 31, 51],
            backgroundThreshold: 10,
        },
    },
    {
        id: "regression-tone-mapping-curves",
        name: "Regression - Tone Mapping Curves of Several Scenes",
        source: "examples/regression-tone-mapping-curves.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Tone Mapping Curves of Several Scenes",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [26, 31, 51],
            backgroundThreshold: 10,
        },
    },
    {
        id: "regression-layered-renderables",
        name: "Regression - Billboards, Sprites and Text in Layered Scenes",
        source: "examples/regression-layered-renderables.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Billboards, Sprites and Text in Layered Scenes",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [26, 31, 51],
            backgroundThreshold: 10,
        },
    },
    {
        id: "regression-mirrored-renderables",
        name: "Regression - Backgrounds, Billboards and Sprites in a Mirroring Task",
        source: "examples/regression-mirrored-renderables.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Backgrounds, Billboards and Sprites in a Mirroring Task",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [26, 31, 51],
            backgroundThreshold: 10,
        },
    },
    {
        id: "regression-offscreen-scene",
        name: "Regression - Scene Rendering Only Offscreen",
        source: "examples/regression-offscreen-scene.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Scene Rendering Only Offscreen",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [26, 31, 51],
            backgroundThreshold: 10,
        },
    },
    {
        // A layered scene over another, a shadow light in each: receivers of
        // one material variant sample their own scene's map.
        id: "regression-two-shadows",
        name: "Regression - Two Scenes With Shadows",
        source: "examples/regression-two-shadows.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Two Scenes With Shadows",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [26, 26, 51],
            backgroundThreshold: 10,
        },
    },
    {
        id: "regression-gltf-node-transform-animation",
        name: "Regression - glTF Node Transform Animation",
        source: "examples/regression-gltf-node-transform-animation.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - glTF Node Transform Animation",
        parity: {
            // Inside the second STEP span of every channel.
            referenceTimeSeconds: 0.75,
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [10, 13, 20],
            backgroundThreshold: 30,
        },
    },
    {
        id: "regression-node-local-attributes",
        name: "Regression - Node Local Attributes",
        source: "examples/regression-node-local-attributes.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Node Local Attributes",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [18, 23, 33],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene144",
        name: "Scene 144 - Bloom",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene144.ts",
        title: "Babylon Lite Native - Bloom",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene217",
        name: "Scene 217 - Material Plugins",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene217.ts",
        title: "Babylon Lite Native - Material Plugins",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [89, 115, 153],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene17",
        name: "Scene 17 - PBR and Standard Thin Instances",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene17.ts",
        title: "Babylon Lite Native - PBR and Standard Thin Instances",
        parity: {
            // 0.000053 / 0.000366 on SDL_GPU and 0.000052 / 0.000357
            // on Dawn. Every differing channel is one count; keep the gate
            // just above that measured envelope.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene20",
        name: "Scene 20 - PBR Emissive Sphere Grid",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene20.ts",
        title: "Babylon Lite Native - PBR Emissive Sphere Grid",
        parity: {
            // The scene owns its deterministic parity pose: this query makes
            // its first before-render callback freeze before rotating any of
            // the 2,500 parented spheres. The compiler folds the same search.
            referenceSearch: "?seekTime=0",
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene66",
        name: "Scene 66 - NME Full Playground",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene66.ts",
        title: "Babylon Lite Native - NME Full Playground",
        parity: {
            referenceSearch: "?freeze=1",
            // 0.000017 / 0.000133 on SDL_GPU and 0.000013 / 0.000097
            // on Dawn; every differing channel is within one count.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene140",
        name: "Scene 140 - NME Alpha-Discard Shadows",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene140.ts",
        title: "Babylon Lite Native - NME Alpha-Discard Shadows",
        parity: {
            // Scene 66's own pose, because this is scene 66 with three
            // things added: the PCF generator refreshes every frame, its
            // casters are bounded by their live morph-expanded AABB, and
            // the caster graph discards its own fragments in the depth
            // pass. All three are REACHED -- the composed caster shader
            // the PCF pass binds carries the discard, and its arm matches
            // the browser's third node module -- but only the discard is
            // OBSERVED. `forceRefreshEveryFrame` is vacuous at a frozen
            // pose: the weights are set once, the camera does not move, so
            // the first frame renders and every later frame would be
            // bit-identical with or without it. The morph bounds are the
            // subject of the note below.
            referenceSearch: "?freeze=1",
            // MEASURED 0.006/0.048 where scene 66 is 0.000017/0.000133 at
            // the same pose, and the hotspots say where the difference
            // is: every one sits on the ground INSIDE the shadow, ringing
            // the holes the caster's discard punches through the depth
            // map. A discarded fragment moves the shadow's edge by
            // whatever fraction of a shadow texel the two rasterizations
            // disagree on, and the PCF kernel then spreads that over the
            // hole's rim -- 96.3% of the region is exact and 99.8% is
            // within five counts, all of it in those rims. Scene 66 has
            // no discard, which is why it has no such band.
            //
            // The morph-target bounds are NOT what this gate observes: an
            // A/B with the provider disabled measures 0.006/0.047, so at
            // the frozen weight the expanded box does not move the ortho
            // fit enough to change a pixel. It is implemented because the
            // scene calls it and the pin computes it live, not because
            // this pose proves it.
            maxFullMad: 0.01,
            maxForegroundMad: 0.06,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene72",
        name: "Scene 72 - NME PBR Full",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene72.ts",
        title: "Babylon Lite Native - NME PBR Full",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [153, 204, 255],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene271",
        name: "Scene 271 - Shadow Light Rebuild",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene271.ts",
        title: "Babylon Lite Native - Shadow Light Rebuild",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene186",
        name: "Scene 186 - Local Cubemap Blending",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene186.ts",
        title: "Babylon Lite Native - Local Cubemap Blending",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [6, 8, 11],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene227",
        name: "Scene 227 - Shared Scene Surfaces",
        ...labScene("scene227"),
        title: "Babylon Lite Native - Shared Scene Surfaces",
        parity: {
            referenceSettle: loaderOverlaySettle,
            // Full-page label rasterization; the canvases match exactly.
            maxFullMad: 0.18,
            maxForegroundMad: 0.24,
            canvasThresholds: { maxFullMad: 0.001, maxForegroundMad: 0.001 },
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene228",
        name: "Scene 228 - Independent Scene Surfaces",
        ...labScene("scene228"),
        title: "Babylon Lite Native - Independent Scene Surfaces",
        parity: {
            referenceSettle: loaderOverlaySettle,
            // Full-page labels; canvas MAD is below 0.000002 on both backends.
            maxFullMad: 0.2,
            maxForegroundMad: 0.18,
            canvasThresholds: { maxFullMad: 0.001, maxForegroundMad: 0.001 },
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene226",
        name: "Scene 226 - Gaussian Splatting glTF",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene226.ts",
        title: "Babylon Lite Native - Gaussian Splatting glTF",
        parity: {
            // The cloud arrives through the pin's own glTF extension rather
            // than a `.ply`, and its rows are bit-identical to scene 120's
            // apart from the half-turn about Z that `_sceneSetup` writes on
            // the node. In the splat family's multisample wobble band, and
            // measured through THIS mask rather than the wider automatic
            // region an unregistered run picks: 0.001 full and 0.003 over
            // the 310,246-pixel cloud on both backends, attributed
            // background 0.000 / edges 0.006 / interior 0.001. Headroom
            // follows scene 126's, the family's other edge-wobbling row.
            maxFullMad: 0.003,
            maxForegroundMad: 0.007,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene90",
        name: "Scene 90 - CSG Operations",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene90.ts",
        title: "Babylon Lite Native - CSG Operations",
        parity: {
            // The solid never reaches the runtime: `createMeshFromCsg` ends
            // at `createMeshFromData`, so the BSP is replayed against the
            // pin at generation and its four arrays are baked. Both
            // backends are byte-identical to the golden, which is also the
            // evidence that Node's V8 and Chrome's agree on the split.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene91",
        name: "Scene 91 - CSG2 Operations",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene91.ts",
        title: "Babylon Lite Native - CSG2 Operations",
        parity: {
            // The unchanged pin's Manifold WASM produces both material
            // partitions at generation. Both backends match every byte of
            // the browser's three boolean rows, including the drawn labels.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 76],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene214",
        name: "Scene 214 - Cascaded Shadow Torus Knots",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene214.ts",
        title: "Babylon Lite Native - Cascaded Shadow Maps",
        parity: {
            // 201 seeded torus knots over a 2000-unit ground under a
            // four-cascade directional generator, with the cascade blend
            // on. The whole cascade array is measured here: the ground
            // sits at view depth 1334-3066, entirely beyond cascade 0.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [127, 153, 191],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene215",
        name: "Scene 215 - Cascaded Shadows On A PBR Receiver",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene215.ts",
        title: "Babylon Lite Native - Cascaded Shadows PBR",
        parity: {
            // The PBR arm of the same generator. The upstream page says
            // PBR renderables ignore CSM in v1; the pin disagrees
            // (`pbr-csm-shadow-fragment`), and this scene is what measures
            // which of the two is true.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [127, 153, 191],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene118",
        name: "Scene 118 - Billboard Sprite Picking",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene118.ts",
        title: "Babylon Lite Native - Billboard Sprite Picking",
        parity: {
            // The pick decides whether the marker box is placed at all, so
            // a miss is 15308 absent pixels rather than a small residual.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [41, 46, 56],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene111",
        name: "Scene 111 - Scene-Wide Light UBO Stress",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene111.ts",
        title: "Babylon Lite Native - Light UBO Stress",
        parity: {
            // Sixteen lights of four kinds over three material families,
            // each light restricted to a mesh-id set, with the ESM
            // directional, PCF spot and PCF directional generators all
            // casting at once. 185 pixels differ from the golden, none by
            // more than five counts, and three differ between the backends
            // by one — but the background mask narrows the region to
            // 120384 px, so the same absolute error normalises to 0.0014.
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [6, 8, 11],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene112",
        name: "Scene 112 - Flight Helmet KTX2",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene112.ts",
        title: "Babylon Lite Native - Flight Helmet KTX2",
        parity: {
            // Fifteen KHR_texture_basisu images transcoded at packaging and
            // uploaded as BC7 blocks, over a DDS background reached without
            // the .env loader. Measured 0.000 / 0.001 on both backends,
            // every differing pixel within seven counts and all of them on
            // the model; the background is exact.
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [53, 53, 82],
            backgroundThreshold: 30,
        },
    },
    {
        id: "scene167",
        name: "Scene 167 - PBR Lightmap",
        source: "corpus/babylon-lite/lab/lite/src/lite/scene167.ts",
        title: "Babylon Lite Native - PBR Lightmap",
        parity: {
            // Every branch of the pin's lightmap fragment at once: the
            // glTF level's uv2 shadowmap-multiply with the sRGB decode and
            // the `uAng` V-flip, and the procedural boxes' additive uv1
            // arm. One pixel differs from the golden on either backend.
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [29, 30, 45],
            backgroundThreshold: 30,
        },
    },
    {
        id: "offscreen",
        name: "Offscreen (Worker)",
        ...labDemo("offscreen"),
        sourceOrigin: "babylon-lite-application",
        title: "Babylon Lite Native - Offscreen (Worker)",
        parity: {
            referenceFrame: 180,
            independentEngines: 2,
            // Full-page residual is the retained UI. Both canvas images differ
            // by at most one channel count from the unchanged upstream page.
            maxFullMad: 0.6,
            maxForegroundMad: 0.75,
            canvasThresholds: { maxFullMad: 0.005, maxForegroundMad: 0.005 },
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        id: "tetris",
        name: "Tetris",
        source: "corpus/babylon-lite/lab/lite/src/demos/tetris.ts",
        sourceOrigin: "babylon-lite-application",
        title: "Babylon Lite Native - Tetris",
        parity: {
            // The residual is UI text rasterization, so the gate sits above
            // the published measurement.
            maxFullMad: 1.3,
            maxForegroundMad: 1.1,
            // Canvas-only lane: the gate is the exact pair the
            // canvas-golden era enforced before the full-page promotion,
            // so a 3D regression cannot hide under the UI font residual
            // the composite thresholds above must absorb.
            canvasThresholds: { maxFullMad: 0.15, maxForegroundMad: 0.15 },
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
            nativeEnvironment: adHocCaptureEnvironment(),
        },
    },
    {
        id: "doom",
        name: "Doom",
        source: "corpus/babylon-lite/lab/lite/src/demos/doom.ts",
        sourceOrigin: "babylon-lite-application",
        title: "Babylon Lite Native - Doom",
        parity: {
            maxFullMad: 0.6,
            maxForegroundMad: 0.6,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
            nativeEnvironment: adHocCaptureEnvironment(),
        },
    },
    {
        id: "quake",
        name: "LibreQuake",
        source: "corpus/babylon-lite/lab/lite/src/demos/quake.ts",
        sourceOrigin: "babylon-lite-application",
        title: "Babylon Lite Native - LibreQuake",
        parity: {
            maxFullMad: 0.1,
            maxForegroundMad: 0.1,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
            // The initial HUD message hides after 3s, then fades for 300ms:
            // frame 211, which the golden also freezes (`goldenFixedFrame`).
            nativeEnvironment: adHocCaptureEnvironment(3500),
        },
    },
    {
        id: "torus-states",
        name: "Torus States",
        source: "corpus/babylon-lite/lab/lite/src/demos/torus-states.ts",
        sourceOrigin: "babylon-lite-application",
        title: "Babylon Lite Native - Torus States",
        parity: {
            // A fixed-clock frame (docs/fidelity.md): the demo reads
            // `performance.now()`. Not the convention's 180 -- its first
            // state switch lands exactly on that frame's 3000 ms.
            referenceFrame: 185,
            maxFullMad: 0.25,
            maxForegroundMad: 0.25,
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 8,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        id: "platformer",
        name: "Platformer",
        source: "corpus/babylon-lite/lab/lite/src/demos/platformer.ts",
        sourceOrigin: "babylon-lite-application",
        title: "Babylon Lite Native - Platformer",
        parity: {
            referenceFrame: 180,
            // The title's gradient-clipped text remains approximate (docs/ui.md).
            maxFullMad: 0.8,
            maxForegroundMad: 0.8,
            // Canvas-only lane: pixel-perfect on both backends
            // (docs/status.md row note); the sprite HUD's effect clock
            // carries the exact double delta.
            canvasThresholds: { maxFullMad: 0.002, maxForegroundMad: 0.002 },
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        id: "break-meshes",
        name: "Break Meshes",
        source: "corpus/babylon-lite/lab/lite/src/demos/break-meshes.ts",
        sourceOrigin: "babylon-lite-application",
        title: "Babylon Lite Native - Break Meshes",
        parity: {
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
            nativeEnvironment: adHocCaptureEnvironment(),
        },
    },
    {
        id: "racer",
        name: "Racer",
        ...labDemo("racer"),
        sourceOrigin: "babylon-lite-application",
        title: "Babylon Lite Native - Racer",
        parity: {
            referenceFrame: 180,
            // Measured 0.179 / 0.179 on both backends, all of it retained
            // HUD text (the canvas-only lane below is 0.004).
            maxFullMad: 0.7,
            maxForegroundMad: 0.7,
            // Canvas-only lane: 0.004 / 0.004 on both backends
            // (docs/status.md row note); the 0.5 pair is the canvas-golden
            // era's own enforced gate.
            canvasThresholds: { maxFullMad: 0.5, maxForegroundMad: 0.5 },
            backgroundColor: [158, 204, 235],
            backgroundThreshold: 30,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        id: "antigravity-racer",
        name: "Antigravity Racer",
        ...labDemo("antigravity-racer"),
        sourceOrigin: "babylon-lite-application",
        title: "Babylon Lite Native - Antigravity Racer",
        parity: {
            referenceFrame: 180,
            // Retained menu text, gradients and rounded edges; the canvas
            // lane isolates the renderer.
            maxFullMad: 2.8,
            maxForegroundMad: 2.85,
            canvasThresholds: {
                maxFullMad: 0.05,
                maxForegroundMad: 0.05,
            },
            backgroundColor: [0, 0, 0],
            backgroundThreshold: 8,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        id: "littlest-tokyo",
        name: "Littlest Tokyo",
        ...labDemo("littlest-tokyo"),
        sourceOrigin: "babylon-lite-application",
        title: "Babylon Lite Native - Littlest Tokyo",
        parity: {
            referenceFrame: 180,
            maxFullMad: 0.2,
            maxForegroundMad: 0.2,
            backgroundColor: [213, 204, 195],
            backgroundThreshold: 30,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        id: "bath-day",
        name: "Bath Day",
        ...labDemo("bath-day"),
        sourceOrigin: "babylon-lite-application",
        title: "Babylon Lite Native - Bath Day",
        parity: {
            referenceFrame: 180,
            maxFullMad: 0.2,
            maxForegroundMad: 0.2,
            backgroundColor: [184, 151, 115],
            backgroundThreshold: 30,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        id: "freeciv",
        name: "Freeciv",
        source: "corpus/babylon-lite/lab/lite/src/demos/freeciv.ts",
        sourceOrigin: "babylon-lite-application",
        title: "Babylon Lite Native - Freeciv",
        parity: {
            referenceFrame: 180,
            // Measured 0.115 / 0.113 on both backends: the map, its
            // sprites and the wandering animals match, and the residual is
            // the DOM city labels' text rasterization (docs/ui.md).
            maxFullMad: 0.2,
            maxForegroundMad: 0.2,
            backgroundColor: [38, 74, 115],
            backgroundThreshold: 30,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        id: "ocean",
        name: "Ocean",
        ...labDemo("ocean"),
        sourceOrigin: "babylon-lite-application",
        title: "Babylon Lite Native - Ocean",
        parity: {
            neutralityPartition: {
                width: 1280,
                height: 720,
                // Native 1280x720 layout of the page's [data-timing] values.
                // Labels, panel geometry, and the status prefix remain in the strict region.
                regions: [
                    ...[
                        "fps",
                        "compute",
                        "spectrum",
                        "fft",
                        "merge",
                        "mipmaps",
                        "total",
                    ].map((name, row) => ({
                        name: `GPU timing ${name}`,
                        x: 212,
                        y: 149 + row * 21,
                        width: 43,
                        height: 14,
                    })),
                    {
                        name: "GPU frame counter",
                        x: 87,
                        y: 298,
                        width: 32,
                        height: 14,
                    },
                ],
            },
            referenceScrollbars: true,
            referenceSearch: "?seekTime=0.1",
            referenceFrame: 30,
            maxFullMad: 0.5,
            maxForegroundMad: 0.5,
            canvasThresholds: {
                maxFullMad: 0.5,
                maxForegroundMad: 0.5,
            },
            backgroundColor: [61, 110, 158],
            backgroundThreshold: 30,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        id: "playroom",
        name: "The Playroom",
        ...labDemo("playroom"),
        sourceOrigin: "babylon-lite-application",
        title: "Babylon Lite Native - The Playroom",
        parity: {
            referenceFrame: 180,
            // Not qualified: the canvas itself differs at the
            // reference frame (docs/status.md row). Gate the HUD and canvas separately.
            maxFullMad: 1.0,
            maxForegroundMad: 0.75,
            canvasThresholds: { maxFullMad: 3.45, maxForegroundMad: 3.2 },
            backgroundColor: [46, 46, 51],
            backgroundThreshold: 30,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        id: "sandblox",
        name: "Sandblox",
        source: "corpus/babylon-lite/lab/lite/src/demos/sandblox.ts",
        sourceOrigin: "babylon-lite-application",
        title: "Babylon Lite Native - Sandblox",
        parity: {
            referenceFrame: 180,
            referenceSearch: "?fresh=1",
            maxFullMad: 0.2,
            maxForegroundMad: 0.2,
            // The scene canvas is byte-identical on both backends. The
            // remaining full-page residual is retained text/icon rasterization.
            canvasThresholds: {
                maxFullMad: 0.001,
                maxForegroundMad: 0.001,
            },
            backgroundColor: [184, 215, 232],
            backgroundThreshold: 30,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        id: "minecraft",
        name: "Voxel Sandbox",
        source: "corpus/babylon-lite/lab/lite/src/demos/minecraft.ts",
        sourceOrigin: "babylon-lite-application",
        title: "Babylon Lite Native - Voxel Sandbox",
        // Shadowed HUD text and block selectors are included in the full-page gate.
        parity: {
            referenceFrame: 180,
            maxFullMad: 0.5,
            maxForegroundMad: 0.5,
            canvasThresholds: { maxFullMad: 0.002, maxForegroundMad: 0.002 },
            backgroundColor: [179, 209, 235],
            backgroundThreshold: 30,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        id: "screen-space-effects",
        name: "Screen-Space Effects",
        ...labDemo("screen-space-effects"),
        sourceOrigin: "babylon-lite-application",
        title: "Babylon Lite Native - Screen-Space Effects",
        parity: {
            // The three temporal effects accumulate 64 samples from a
            // stable view, so the convention's frame 180 is well past
            // convergence and each producer's phase is the same on both
            // sides. The canvas is byte-exact on both backends; the
            // 0.082 / 0.100 full-page residual is the four retained-UI
            // toggle buttons (glyph rasterization, docs/ui.md), where the
            // two backends agree exactly, so one gate pair covers both.
            referenceFrame: 180,
            maxFullMad: 0.41,
            maxForegroundMad: 0.5,
            canvasThresholds: { maxFullMad: 0.002, maxForegroundMad: 0.002 },
            // The demo clears to 0.025 grey, which is 6 in every channel;
            // the box's own darkest walls sit well above 14, so a tight
            // radius keeps them in the foreground.
            backgroundColor: [6, 6, 6],
            backgroundThreshold: 8,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        id: "npe-sprite2d",
        name: "NPE on Sprite2D",
        source: "corpus/babylon-lite/lab/lite/src/demos/npe-sprite2d.ts",
        sourceOrigin: "babylon-lite-application",
        title: "Babylon Lite Native - NPE Sprite2D",
        parity: {
            // A live node-particle system drawn by the pure-2D bridge: the
            // simulation runs natively from the lowered graph and both
            // sides draw the pinned mulberry32 sequence, so the frame is a
            // fixed count of animate calls from a fixed clock.
            referenceFrame: 180,
            maxFullMad: 0.01,
            maxForegroundMad: 0.01,
            // The renderer clears to (0.015, 0.007, 0.035): 4, 2, 9 in
            // 8-bit; the flare's dimmest fringe sits well above that.
            backgroundColor: [4, 2, 9],
            backgroundThreshold: 8,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        id: "mosquito-amber",
        name: "Mosquito in Amber",
        source: "corpus/babylon-lite/lab/lite/src/demos/mosquito-amber.ts",
        sourceOrigin: "babylon-lite-application",
        title: "Babylon Lite Native - Mosquito in Amber",
        parity: {
            // Scene 176's transmissive amber as the demo ships it: a fixed
            // camera, the studio HDR as IBL plus a blurred PBR skybox and
            // the frame-graph scene-texture transmission copy. Nothing
            // animates, so the convention's frame 180 is the settled load.
            referenceFrame: 180,
            maxFullMad: 0.001,
            maxForegroundMad: 0.002,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        id: "calculator",
        name: "Calculator",
        ...labDemo("calculator"),
        sourceOrigin: "babylon-lite-application",
        title: "Babylon Lite Native - Calculator",
        parity: {
            // The graph's onStart cascade runs on the first before-render
            // tick and the demo's auto-rotate turns the camera a fixed
            // angle per frame, so the pose is a frame count from a fixed
            // clock. The canvas is byte-exact on both backends (canvas-only
            // pixel-perfect); the full-page residual is the page's chrome,
            // whose boxes match Chromium's within 0.02 px, so it is glyph
            // rasterization, not layout. Both backends measure the same, so
            // one gate pair covers both.
            referenceFrame: 180,
            maxFullMad: 0.25,
            maxForegroundMad: 1.05,
            canvasThresholds: { maxFullMad: 0.01, maxForegroundMad: 0.01 },
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        id: "trogir-streaming",
        name: "Trogir Gaussian Splat Streaming",
        ...labDemo("trogir-streaming"),
        sourceOrigin: "babylon-lite-application",
        title: "Babylon Lite Native - Trogir Gaussian Splat Streaming",
        parity: {
            neutralityPartition: {
                width: 1280,
                height: 720,
                // The HUD's live values, laid out natively at the start of the
                // stats value column: the frame rate (#fps) and the first
                // coarse frame (#firstFrame, wall milliseconds). Their labels
                // and the other stats stay strict.
                regions: [
                    {
                        name: "Frame rate",
                        x: 243,
                        y: 55,
                        width: 100,
                        height: 16,
                    },
                    {
                        name: "First coarse frame",
                        x: 243,
                        y: 95,
                        width: 100,
                        height: 16,
                    },
                ],
            },
            // The splats stream from the public dataset at run time, so the
            // state the capture compares arrives at a different frame on
            // every run: both captures wait for the stream to settle.
            referenceSettle: {
                key: "streamPhase",
                values: ["idle"],
                settleMilliseconds: 3000,
            },
            // The canvas matches the settled browser frame (0.000); the
            // full-page residual is the retained HUD over it: text
            // rasterization (0.273 measured) and the live frame-rate and
            // first coarse frame values (0.035), which move every run.
            maxFullMad: 0.33,
            maxForegroundMad: 0.33,
            canvasThresholds: { maxFullMad: 0.01, maxForegroundMad: 0.01 },
            backgroundColor: [8, 11, 14],
            backgroundThreshold: 30,
        },
    },
    {
        id: "mesh-lod",
        name: "MeshLoD Statue Streaming",
        // The lab page around the demo: its HUD, its loading overlay and
        // error banner, which its own classic scripts drive.
        ...labDemo("mesh-lod"),
        sourceOrigin: "babylon-lite-application",
        title: "Babylon Lite Native - MeshLoD Statue Streaming",
        parity: {
            neutralityPartition: {
                width: 1280,
                height: 720,
                // The diagnostics panel's GPU timing, a live measurement.
                regions: [
                    {
                        name: "GPU timing",
                        x: 1150,
                        y: 536,
                        width: 100,
                        height: 16,
                    },
                ],
            },
            // The statue's pages stream through the demo's simulated network
            // after it signals ready, so both captures wait for them.
            referenceSettle: {
                key: "ready",
                values: ["true"],
                settleMilliseconds: 8000,
            },
            // The full-page gate includes the HUD and its live GPU timing.
            maxFullMad: 0.5,
            maxForegroundMad: 0.5,
            canvasThresholds: { maxFullMad: 0.01, maxForegroundMad: 0.01 },
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
        },
    },
    {
        id: "navcat",
        name: "Navcat Navigation",
        // The lab page around the demo: its control panel and status line.
        ...labDemo("navcat"),
        sourceOrigin: "babylon-lite-application",
        title: "Babylon Lite Native - Navcat Navigation",
        parity: {
            // The route and its debug overlays are drawn once, before the
            // engine starts and the page signals ready.
            referenceSettle: {
                key: "ready",
                values: ["true"],
                settleMilliseconds: 1000,
            },
            // The canvas matches the settled browser frame (0.000 on both
            // backends); the full-page residual is the control panel's
            // glyph and rounded-corner rasterization (0.060 / 0.182 measured
            // on both, docs/ui.md).
            maxFullMad: 0.07,
            maxForegroundMad: 0.2,
            canvasThresholds: { maxFullMad: 0.01, maxForegroundMad: 0.01 },
            // The demo clears to (0.06, 0.11, 0.17): 15, 28, 43 in 8-bit.
            backgroundColor: [15, 28, 43],
            backgroundThreshold: 30,
        },
    },
    {
        id: "ambient-occlusion",
        name: "Ambient Occlusion",
        // The lab page around the demo: its control panel, GPU timing
        // panel and status line.
        ...labDemo("ambient-occlusion"),
        sourceOrigin: "babylon-lite-application",
        title: "Babylon Lite Native - Ambient Occlusion",
        parity: {
            neutralityPartition: {
                width: 1280,
                height: 720,
                // The GPU timing panel's values: live measurements.
                regions: [
                    {
                        name: "GPU timings",
                        x: 998,
                        y: 58,
                        width: 250,
                        height: 72,
                    },
                ],
            },
            // The skin and morph animation and the temporal AO history are
            // a frame count from the fixed clock; frame 180 is past the
            // history's 16-sample convergence. The full-page gate includes
            // the control panel and live GPU timing values.
            referenceFrame: 180,
            maxFullMad: 0.5,
            maxForegroundMad: 0.5,
            canvasThresholds: { maxFullMad: 0.01, maxForegroundMad: 0.01 },
            // The demo clears to (0.045, 0.055, 0.075): 11, 14, 19 in 8-bit.
            backgroundColor: [11, 14, 19],
            backgroundThreshold: 8,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        id: "screen-space-reflections",
        name: "Screen-Space Reflections",
        ...labDemo("screen-space-reflections"),
        sourceOrigin: "babylon-lite-application",
        title: "Babylon Lite Native - Screen-Space Reflections",
        parity: {
            neutralityPartition: {
                width: 1280,
                height: 720,
                // The GPU timing panel's values: live measurements.
                regions: [
                    {
                        name: "GPU timings",
                        x: 990,
                        y: 52,
                        width: 274,
                        height: 180,
                    },
                ],
            },
            // MEASURED 0.751/0.816 on SDL_GPU and 0.733/0.797 on Dawn for the
            // full page (control panel sliders/checkboxes/selects, status bar,
            // and live GPU timings panel); the canvas-only lane is 0.000/0.000
            // on both backends.
            referenceFrame: 180,
            maxFullMad: 0.9,
            maxForegroundMad: 0.95,
            canvasThresholds: { maxFullMad: 0.002, maxForegroundMad: 0.002 },
            backgroundColor: [3, 4, 7],
            backgroundThreshold: 12,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        id: "volumetric-fog",
        name: "Volumetric Fog",
        ...labDemo("volumetric-fog"),
        sourceOrigin: "babylon-lite-application",
        title: "Babylon Lite Native - Volumetric Fog",
        parity: {
            // MEASURED 0.106/0.094 on SDL_GPU and Dawn for the full page (tall
            // scrollable sidebar with 5 <details> sections, 6 range sliders, 10
            // color swatches, select, buttons, footer, and GPU timings toggle);
            // the canvas-only lane is 0.001/0.001.
            referenceScrollbars: true,
            referenceFrame: 180,
            maxFullMad: 0.2,
            maxForegroundMad: 0.2,
            canvasThresholds: { maxFullMad: 0.005, maxForegroundMad: 0.005 },
            backgroundColor: [16, 21, 34],
            backgroundThreshold: 20,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
    {
        id: "regression-timer-callback-cells",
        name: "Regression - Timer Callback Cells",
        source: "examples/regression-timer-callback-cells.ts",
        sourceOrigin: "bblitec-regression",
        title: "Babylon Lite Native - Timer Callback Cells",
        parity: {
            // The countdown flips at 2.1 s and the interval's third period
            // lands at 1.2 s on the fixed clock; frame 180 is 3.0 s, past
            // both, and no fixed-pose corpus scene observes a stored
            // callback's write.
            referenceFrame: 180,
            maxFullMad: 0.001,
            maxForegroundMad: 0.001,
            backgroundColor: [9, 11, 18],
            backgroundThreshold: 30,
            nativeEnvironment: fixedCaptureEnvironment(),
        },
    },
];

/**
 * The pin's right-handed twins: the corpus scenes its `scene-config.json`
 * marks `rightHanded` (`upstream-corpus.ts`), which the lab builds under
 * `babylon-lite-rh` and whose lab file only imports its base scene. A twin
 * takes its base entry's pose and gates, with its own id, source and
 * conditions, and the gates it measures apart.
 */

const rightHandedGates: Readonly<
    Record<
        string,
        Pick<
            SceneParityDefinition,
            "maxFullMad" | "maxForegroundMad" | "dawnThresholds"
        >
    >
> = {
    // MEASURED: SDL_GPU 0.0005/0.0005 (71 px on the steps behind the bench,
    // max 34), Dawn exact; the base scene's SDL_GPU residual is the same
    // backend-only class (25 px, max 10).
    scene343: {
        maxFullMad: 0.001,
        maxForegroundMad: 0.001,
        dawnThresholds: { maxFullMad: 0.0002, maxForegroundMad: 0.0002 },
    },
};

function rightHandedTwin(row: CorpusScene): SceneInput {
    const specifier = sideEffectImportSpecifier(
        readFileSync(resolve(compilerRepositoryRoot(), row.source), "utf8"),
    );
    const base =
        specifier === undefined
            ? undefined
            : /^scene(\d+)$/.exec(basename(specifier, extname(specifier)))?.[1];
    const source = authoredInputs.find(({ id }) => id === `scene${base}`);
    const prefix = `Scene ${base} - `;
    const twin = row.id.slice("scene".length);
    if (
        base === undefined ||
        !source?.parity ||
        !source.name.startsWith(prefix)
    )
        throw new Error(
            `Right-handed twin ${row.id} imports no registered base scene.`,
        );
    // Draw-id attribution is the base scene's own diagnostic.
    const { attribution: _attribution, ...parity } = source.parity;
    return {
        id: row.id,
        name: `Scene ${twin} - ${source.name.slice(prefix.length)} (Right-Handed)`,
        source: row.source,
        title: `${source.title} (Right-Handed)`,
        conditions: [RIGHT_HANDED_CONDITION],
        parity: { ...parity, ...rightHandedGates[row.id] },
    };
}

const sceneInputs: readonly SceneInput[] = [
    ...authoredInputs,
    ...readBabylonLiteCorpus(compilerRepositoryRoot())
        .scenes.filter((row) => row.rightHanded)
        .map(rightHandedTwin),
];

/**
 * Apply the paths a scene id implies. Every one of these is derivable
 * from the id, and the ad-hoc path below derives the same set for an
 * unregistered source, so restating them per entry only created a place
 * for them to disagree.
 */
function withDerivedPaths(scene: SceneInput): SceneDefinition {
    const { parity, output, buildDirectory, ...rest } = scene;
    const tree = sceneTree(scene.id);
    const resolved: SceneDefinition = {
        ...rest,
        output: output ?? tree.output,
        buildDirectory: buildDirectory ?? tree.buildDirectory,
    };
    if (!parity) {
        return resolved;
    }
    if (
        parity.referenceSettle !== undefined &&
        (parity.referenceFrame !== undefined ||
            parity.referenceTimeSeconds !== undefined)
    ) {
        throw new Error(
            `Scene '${scene.id}' captures on a settled canvas state; it cannot also freeze a frame or seek.`,
        );
    }
    const parityWithSeek = {
        ...parity,
        ...derivedSeekEnvironment(scene.id, parity),
    };
    const parityWithFrame = {
        ...parityWithSeek,
        ...derivedReferenceFrameEnvironment(scene.id, parityWithSeek),
        // The native run waits on the same canvas state the browser does.
        ...(parity.referenceSettle !== undefined
            ? {
                  nativeEnvironment: {
                      ...parityWithSeek.nativeEnvironment,
                      ...referenceSettleEnvironment(parity.referenceSettle),
                  },
              }
            : {}),
    };
    return {
        ...resolved,
        parity: {
            ...parityWithFrame,
            ...(parity.referenceSearch !== undefined
                ? {
                      nativeEnvironment: {
                          ...parityWithFrame.nativeEnvironment,
                          BBLITE_LOCATION_SEARCH: parity.referenceSearch || "?",
                      },
                  }
                : {}),
            reference: parity.reference ?? {
                kind: "source",
                path: `reference/${scene.id}/babylon-lite-golden.png`,
            },
            outputDirectory:
                parity.outputDirectory ?? `artifacts/parity/${scene.id}`,
        },
    };
}

/** Derive the native capture gate from the deterministic browser frame. */
function derivedReferenceFrameEnvironment(
    sceneId: string,
    parity: NonNullable<SceneInput["parity"]>,
): { nativeEnvironment?: Record<string, string> } {
    const frame = parity.referenceFrame;
    const explicit = parity.nativeEnvironment?.BBLITE_SCREENSHOT_FRAME;
    if (frame === undefined) return {};
    if (!Number.isInteger(frame) || frame < 1) {
        throw new Error(
            `Scene '${sceneId}' has invalid referenceFrame=${frame}.`,
        );
    }
    if (explicit !== undefined && Number(explicit) !== frame) {
        throw new Error(
            `Scene '${sceneId}' spells its capture frame twice and they disagree: ` +
                `referenceFrame=${frame} but BBLITE_SCREENSHOT_FRAME='${explicit}'.`,
        );
    }
    return {
        nativeEnvironment: {
            ...parity.nativeEnvironment,
            BBLITE_SCREENSHOT_FRAME: String(frame),
            ...engineFrameCapture,
        },
    };
}

/**
 * The measured pose, spelled once. `referenceTimeSeconds` is where the
 * registry pins it (the browser capture and `capture --native`/`diff`
 * read it), and the native parity run reads
 * `nativeEnvironment.BBLITE_ANIMATION_SEEK_SECONDS` — 23 entries used to
 * hand-pair the two with nothing enforcing the pairing, and drift would
 * have split the native run's pose from the browser capture's silently. The env var is derived here;
 * an entry that still spells it must agree numerically (a different
 * spelling of the same number, `"1.0"` for 1, is kept as written) and a
 * disagreement refuses loudly rather than letting either copy win.
 */
function derivedSeekEnvironment(
    sceneId: string,
    parity: NonNullable<SceneInput["parity"]>,
): { nativeEnvironment?: Record<string, string> } {
    const pose = parity.referenceTimeSeconds;
    const explicit = parity.nativeEnvironment?.BBLITE_ANIMATION_SEEK_SECONDS;
    if (pose === undefined) {
        if (explicit !== undefined) {
            throw new Error(
                `Scene '${sceneId}' sets BBLITE_ANIMATION_SEEK_SECONDS=${explicit} ` +
                    "with no referenceTimeSeconds: the native side would render a pose " +
                    "the browser capture never sees. Pin referenceTimeSeconds instead.",
            );
        }
        return {};
    }
    if (explicit !== undefined && Number(explicit) !== pose) {
        throw new Error(
            `Scene '${sceneId}' spells its pose twice and they disagree: ` +
                `referenceTimeSeconds=${pose} but ` +
                `BBLITE_ANIMATION_SEEK_SECONDS='${explicit}'. One pose, one spelling.`,
        );
    }
    return {
        nativeEnvironment: {
            ...parity.nativeEnvironment,
            BBLITE_ANIMATION_SEEK_SECONDS: explicit ?? String(pose),
        },
    };
}

export const scenes: readonly SceneDefinition[] =
    sceneInputs.map(withDerivedPaths);

export function getScene(id: string): SceneDefinition {
    const scene = scenes.find((candidate) => candidate.id === id);
    if (!scene) {
        throw new Error(
            `Unknown scene '${id}'. Available scenes: ${scenes.map(({ id: sceneId }) => sceneId).join(", ")}.`,
        );
    }
    return scene;
}

export function isRegisteredScene(scene: SceneDefinition): boolean {
    return scenes.some(
        (candidate) =>
            candidate.id === scene.id &&
            resolve(candidate.source) === resolve(scene.source),
    );
}

function defaultSceneName(id: string): string {
    return id
        .split("-")
        .filter(Boolean)
        .map((part) => part[0]!.toUpperCase() + part.slice(1))
        .join(" ");
}

export function resolveScene(idOrSource: string): SceneDefinition {
    const absoluteSource = resolve(idOrSource);
    const registered =
        scenes.find(({ id }) => id === idOrSource) ??
        scenes.find(
            ({ source, page }) =>
                resolve(source) === absoluteSource ||
                (page !== undefined && resolve(page.path) === absoluteSource),
        );
    const { siteRoot, publicDir } = adHocSceneOptions;
    if (registered) {
        if (siteRoot !== undefined || publicDir !== undefined)
            throw new Error(
                `--site-root and --public-dir apply to an ad-hoc source, not registered scene '${registered.id}'.`,
            );
        return registered;
    }
    // An HTML page is a source too: it names its entry and hosts it.
    if (
        !existsSync(absoluteSource) ||
        !statSync(absoluteSource).isFile() ||
        !(
            extname(absoluteSource).toLowerCase() === ".ts" ||
            isHostPagePath(absoluteSource)
        )
    ) {
        throw new Error(
            `Unknown scene, TypeScript source or HTML page '${idOrSource}'. Registered scenes: ` +
                scenes.map(({ id }) => id).join(", "),
        );
    }
    // A source outside the repository keeps the relative path that reaches
    // it, or its absolute path where none exists (another drive).
    const repositoryPath = (path: string): string => {
        const relativePath = relative(resolve("."), path);
        return (isAbsolute(relativePath) ? path : relativePath).replace(
            /\\/g,
            "/",
        );
    };
    // A page's source is the entry its module script names.
    // Its site serves the deployment's public directory.
    const page = isHostPagePath(absoluteSource)
        ? {
              path: repositoryPath(absoluteSource),
              ...(siteRoot !== undefined
                  ? { root: repositoryPath(resolve(siteRoot)) }
                  : {}),
              ...(publicDir !== undefined
                  ? { publicDir: repositoryPath(resolve(publicDir)) }
                  : {}),
          }
        : undefined;
    const source = page
        ? repositoryPath(readHostPageEntry(page))
        : repositoryPath(absoluteSource);
    const id = basename(absoluteSource, extname(absoluteSource))
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
    if (!id)
        throw new Error(`Unable to derive a scene id from '${idOrSource}'.`);
    if (scenes.some((candidate) => candidate.id === id)) {
        throw new Error(
            `Ad-hoc source '${source}' derives registered scene id '${id}'. Rename the source file.`,
        );
    }
    const name = defaultSceneName(id);
    const { output, buildDirectory } = sceneTree(id);
    return {
        id,
        name,
        source,
        ...(page ? { page } : {}),
        ...(siteRoot !== undefined
            ? { siteRoot: repositoryPath(resolve(siteRoot)) }
            : {}),
        ...(publicDir !== undefined
            ? { publicDir: repositoryPath(resolve(publicDir)) }
            : {}),
        output,
        title: `Babylon Lite Native - ${name}`,
        buildDirectory,
        parity: {
            reference: {
                kind: "source",
                path: `reference/${id}/babylon-lite-golden.png`,
            },
            outputDirectory: `artifacts/parity/${id}`,
            backgroundColor: [51, 51, 77],
            backgroundThreshold: 30,
            // Browser captures settle for a fixed wall-clock span. Simulate
            // the same span deterministically without asking an external
            // source to carry harness-only timing edits.
            nativeEnvironment: adHocCaptureEnvironment(),
        },
    };
}
import { existsSync, readFileSync, statSync } from "node:fs";
import type { CompileOptions, HostPageProgram } from "./compiler/types.js";
import { compilerRepositoryRoot } from "./repository-root.js";
import { sceneTree } from "./scene-trees.js";
import { sideEffectImportSpecifier } from "./typescript-module-specifiers.js";
import { readBabylonLiteCorpus, type CorpusScene } from "./upstream-corpus.js";
import {
    hostPageCompileOptions,
    hostPageRoot,
    isHostPagePath,
    readHostPage,
    readHostPageEntry,
} from "./host-page.js";
import {
    adHocCaptureEnvironment,
    engineFrameCapture,
    fixedCaptureEnvironment,
} from "./capture-timing.js";
import {
    basename,
    dirname,
    extname,
    isAbsolute,
    relative,
    resolve,
    sep,
} from "node:path";

/**
 * The registered application demos: the sources closest to a real
 * program's lifetime, which is what a long-run measurement wants.
 */
export const applicationScenes: readonly SceneDefinition[] = scenes.filter(
    (scene) => scene.sourceOrigin === "babylon-lite-application",
);
