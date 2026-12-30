import assert from "node:assert/strict";
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import {
    configureAdHocScenes,
    getScene,
    referenceSettleEnvironment,
    registrySceneCompileOptions,
    resolveScene,
    sceneReferencePage,
    scenes,
} from "../src/scene-registry.js";
import { validateReferenceCapture } from "../src/parity-scene.js";

test("registers unique generated scene targets", () => {
    assert.deepEqual(
        scenes
            .filter(
                ({ sourceOrigin }) =>
                    sourceOrigin !== "babylon-lite-application",
            )
            .map(({ id }) => id),
        [
            "primitives",
            "scene1",
            "scene3",
            "scene6",
            "scene14",
            "scene24",
            "scene28",
            "scene29",
            "scene31",
            "scene33",
            "scene35",
            "scene231",
            "scene216",
            "scene150",
            "scene178",
            "scene210",
            "scene212",
            "scene243",
            "scene246",
            "scene247",
            "scene252",
            "scene254",
            "scene255",
            "scene258",
            "scene259",
            "scene265",
            "scene2",
            "scene7",
            "scene8",
            "scene5",
            "scene10",
            "scene12",
            "scene13",
            "scene32",
            "scene159",
            "scene160",
            "scene161",
            "scene162",
            "scene165",
            "scene163",
            "scene164",
            "audit-shader-frame-graph",
            "regression-runtime-sweep",
            "regression-sprite-layer-arms",
            "regression-host-page",
            "regression-page-scene-canvas",
            "regression-page-canvas",
            "regression-filter-values",
            "regression-retained-svg",
            "regression-markup-values",
            "regression-grid-placement",
            "regression-instanced-ground",
            "regression-morph-ground",
            "regression-light-setters",
            "regression-property-animation-paths",
            "regression-mesh-flags",
            "regression-physics-aggregate-options",
            "regression-physics-floating-origin",
            "regression-material-falloff",
            "regression-opacity-alpha-write",
            "regression-blend-alpha-write",
            "regression-effect-blend",
            "regression-runtime-options",
            "regression-engine-calls",
            "regression-material-view",
            "regression-scene-replacement",
            "regression-scene-shared-target",
            "regression-no-camera-floating-origin",
            "regression-texture-region-writes",
            "regression-archive-textures",
            "regression-vat-time",
            "regression-render-target-sampler",
            "regression-vat-bone-texture",
            "regression-case-split-options",
            "regression-member-selected-material",
            "regression-uniform-discard",
            "regression-csm-static-cache",
            "regression-csm-coverage",
            "regression-render-task-transmission",
            "regression-mesh-opacity-runtime",
            "regression-mesh-opacity-geometry",
            "regression-geometry-velocity",
            "regression-geometry-velocity-standard",
            "regression-geometry-velocity-preload",
            "regression-mesh-opacity-transmission",
            "scene168",
            "scene176",
            "scene213",
            "scene151",
            "scene154",
            "scene152",
            "scene153",
            "scene157",
            "scene158",
            "scene155",
            "scene156",
            "scene240",
            "scene241",
            "scene250",
            "scene170",
            "regression-nav-crowd",
            "scene171",
            "scene172",
            "scene173",
            "regression-nav-obstacles",
            "scene174",
            "scene175",
            "regression-track-clamp",
            "scene110",
            "scene120",
            "scene121",
            "scene122",
            "scene123",
            "scene124",
            "scene125",
            "scene126",
            "scene127",
            "scene128",
            "scene129",
            "scene113",
            "scene114",
            "scene115",
            "scene116",
            "scene117",
            "scene145",
            "scene146",
            "scene248",
            "scene245",
            "scene249",
            "scene257",
            "scene266",
            "scene267",
            "scene268",
            "scene269",
            "scene270",
            "scene30",
            "scene256",
            "scene260",
            "scene34",
            "scene9",
            "scene242",
            "scene23",
            "scene40",
            "scene179",
            "scene166",
            "scene100",
            "scene101",
            "scene104",
            "scene105",
            "scene102",
            "scene103",
            "scene290",
            "scene106",
            "scene46",
            "scene47",
            "scene48",
            "scene49",
            "scene272",
            "scene273",
            "scene274",
            "scene244",
            "scene37",
            "scene253",
            "scene16",
            "scene44",
            "scene41",
            "scene42",
            "scene45",
            "scene43",
            "scene38",
            "scene39",
            "scene21",
            "scene19",
            "scene15",
            "scene50",
            "scene51",
            "scene52",
            "scene53",
            "scene56",
            "scene57",
            "scene92",
            "scene93",
            "scene94",
            "scene95",
            "scene96",
            "scene97",
            "scene54",
            "scene55",
            "scene98",
            "scene99",
            "scene177",
            "scene26",
            "scene27",
            "scene142",
            "scene143",
            "scene261",
            "scene180",
            "scene181",
            "scene275",
            "scene147",
            "scene11",
            "scene148",
            "scene149",
            "scene58",
            "scene59",
            "scene60",
            "scene64",
            "scene61",
            "scene77",
            "scene78",
            "scene79",
            "scene80",
            "scene82",
            "scene83",
            "scene85",
            "scene86",
            "scene88",
            "scene89",
            "scene63",
            "scene67",
            "scene68",
            "scene69",
            "scene70",
            "scene71",
            "scene84",
            "scene62",
            "scene81",
            "scene87",
            "scene74",
            "scene75",
            "scene76",
            "scene262",
            "scene263",
            "scene264",
            "scene276",
            "scene277",
            "scene280",
            "scene281",
            "scene283",
            "scene284",
            "scene286",
            "scene278",
            "scene279",
            "scene300",
            "scene301",
            "scene302",
            "scene73",
            "scene303",
            "scene304",
            "scene187",
            "scene305",
            "scene306",
            "scene316",
            "scene317",
            "scene318",
            "scene319",
            "scene320",
            "scene348",
            "scene349",
            "scene350",
            "scene351",
            "scene352",
            "scene354",
            "scene359",
            "scene360",
            "scene361",
            "scene362",
            "scene363",
            "scene364",
            "scene366",
            "scene367",
            "scene368",
            "scene369",
            "scene371",
            "scene372",
            "scene282",
            "scene218",
            "scene219",
            "scene220",
            "scene221",
            "scene222",
            "scene223",
            "scene224",
            "scene225",
            "scene211",
            "scene229",
            "scene230",
            "scene25",
            "scene36",
            "scene251",
            "scene18",
            "scene4",
            "scene203",
            "scene205",
            "scene204",
            "scene206",
            "scene207",
            "scene200",
            "scene201",
            "scene202",
            "scene209",
            "scene65",
            "scene141",
            "scene22",
            "regression-gltf-sparse",
            "regression-gltf-uv-sets",
            "regression-gltf-topology",
            "regression-gltf-material-winding",
            "regression-gltf-material-winding-right-handed",
            "regression-right-handed-shader-winding",
            "regression-gltf-step-animation",
            "regression-device-recovery-scenes",
            "regression-overlay-swapchain-tasks",
            "regression-overlay-post-process",
            "regression-overlay-post-process-single-sample",
            "regression-overlay-gpu-timing",
            "regression-two-ssr",
            "regression-cookies",
            "regression-splat-scenes",
            "regression-container-removal",
            "regression-layered-environments",
            "regression-environment-after-registration",
            "regression-environment-after-start",
            "regression-environment-rebuilds",
            "regression-background-loads",
            "regression-late-fog",
            "regression-tone-mapping-curves",
            "regression-layered-renderables",
            "regression-mirrored-renderables",
            "regression-offscreen-scene",
            "regression-two-shadows",
            "regression-gltf-node-transform-animation",
            "regression-node-local-attributes",
            "scene144",
            "scene217",
            "scene17",
            "scene20",
            "scene66",
            "scene140",
            "scene72",
            "scene271",
            "scene186",
            "scene227",
            "scene228",
            "scene226",
            "scene90",
            "scene91",
            "scene214",
            "scene215",
            "scene118",
            "scene111",
            "scene112",
            "scene167",
            "regression-timer-callback-cells",
            ...[
                321, 322, 323, 324, 325, 326, 327, 328, 329, 330, 331, 332, 333,
                334, 335, 336, 337, 338, 339, 340, 341, 342, 343, 344, 345, 346,
                347, 353, 365, 370,
            ].map((twin) => `scene${twin}`),
        ],
    );
    // A right-handed twin builds its base scene's program under the pin's
    // right-handed condition, with the base entry's pose and gates.
    const twin = getScene("scene322");
    assert.deepEqual(twin.conditions, ["babylon-lite-rh"]);
    assert.equal(
        twin.name,
        "Scene 322 - Alien Morph and Skeleton (Right-Handed)",
    );
    assert.equal(
        twin.parity?.referenceTimeSeconds,
        getScene("scene5").parity?.referenceTimeSeconds,
    );
    assert.equal(getScene("scene323").parity?.attribution, undefined);
    assert.deepEqual(
        scenes
            .filter(
                ({ sourceOrigin }) =>
                    sourceOrigin === "babylon-lite-application",
            )
            .map(({ id }) => id),
        [
            "offscreen",
            "tetris",
            "doom",
            "quake",
            "torus-states",
            "platformer",
            "break-meshes",
            "racer",
            "antigravity-racer",
            "littlest-tokyo",
            "bath-day",
            "freeciv",
            "ocean",
            "playroom",
            "sandblox",
            "minecraft",
            "screen-space-effects",
            "npe-sprite2d",
            "mosquito-amber",
            "calculator",
            "trogir-streaming",
            "mesh-lod",
            "navcat",
            "ambient-occlusion",
            "screen-space-reflections",
            "volumetric-fog",
        ],
    );
    assert.equal(
        new Set(scenes.map(({ output }) => output)).size,
        scenes.length,
    );
    // Entries carry only what is theirs; every path a scene id implies is
    // derived, so the registry cannot restate one of them incorrectly.
    for (const scene of scenes) {
        if (scene.id === "primitives") continue;
        assert.equal(scene.output, `generated/${scene.id}`);
        assert.equal(scene.buildDirectory, `native/build-${scene.id}-release`);
        if (!scene.parity) continue;
        assert.equal(
            scene.parity.reference.path,
            `reference/${scene.id}/babylon-lite-golden.png`,
        );
        assert.equal(
            scene.parity.outputDirectory,
            `artifacts/parity/${scene.id}`,
        );
    }
    // An entry that needs a different target still gets it.
    assert.equal(getScene("primitives").buildDirectory, "native/build-sdl");
    assert.equal(getScene("primitives").output, "generated/primitives");
    assert.equal(getScene("scene10").parity?.reference.kind, "source");
    assert.equal(getScene("scene2").parity?.maxFullMad, 0.01);
    assert.equal(getScene("scene163").parity?.maxFullMad, 0.001);
    assert.equal(
        getScene("audit-shader-frame-graph").parity?.maxFullMad,
        0.001,
    );
    assert.equal(
        getScene("audit-shader-frame-graph").sourceOrigin,
        "bblitec-regression",
    );
    assert.equal(
        getScene("regression-track-clamp").sourceOrigin,
        "bblitec-regression",
    );
    assert.equal(getScene("scene8").parity?.maxFullMad, 0.2);
    const nodeGeometry = getScene("scene149").parity!;
    assert.equal(nodeGeometry.maxFullMad, 0.02);
    assert.equal(nodeGeometry.maxForegroundMad, 0.02);
    assert.deepEqual(nodeGeometry.backgroundColor, [51, 51, 76]);
    assert.equal(nodeGeometry.backgroundThreshold, 8);
    assert.equal(nodeGeometry.referenceSearch, undefined);
    assert.equal(nodeGeometry.referenceTimeSeconds, undefined);
    assert.equal(nodeGeometry.referenceFrame, undefined);
    assert.equal(getScene("scene176").parity?.reference.kind, "source");
    assert.equal(getScene("scene213").parity?.reference.kind, "source");
    assert.equal(getScene("platformer").parity?.referenceFrame, 180);
    assert.equal(
        getScene("platformer").parity?.nativeEnvironment
            ?.BBLITE_SCREENSHOT_FRAME,
        "180",
    );
    assert.equal(getScene("platformer").parity?.maxFullMad, 0.8);
    assert.equal(getScene("break-meshes").parity?.maxFullMad, 0.001);
    assert.equal(getScene("break-meshes").parity?.maxForegroundMad, 0.001);
    assert.equal(getScene("racer").parity?.referenceFrame, 180);
    assert.equal(
        getScene("racer").page?.path,
        "corpus/babylon-lite/lab/lite/demo-racer.html",
    );
    assert.equal(
        getScene("antigravity-racer").page?.path,
        "corpus/babylon-lite/lab/lite/demo-antigravity-racer.html",
    );
    assert.equal(
        getScene("racer").parity?.nativeEnvironment?.BBLITE_SCREENSHOT_FRAME,
        "180",
    );
    assert.equal(getScene("antigravity-racer").name, "Antigravity Racer");
    assert.equal(getScene("antigravity-racer").parity?.referenceFrame, 180);
    assert.equal(
        getScene("antigravity-racer").parity?.nativeEnvironment
            ?.BBLITE_SCREENSHOT_FRAME,
        "180",
    );
    assert.equal(getScene("littlest-tokyo").parity?.referenceFrame, 180);
    assert.equal(
        getScene("littlest-tokyo").page?.path,
        "corpus/babylon-lite/lab/lite/demo-littlest-tokyo.html",
    );
    assert.equal(
        getScene("bath-day").page?.path,
        "corpus/babylon-lite/lab/lite/demo-bath-day.html",
    );
    // A lab page's site serves the lab's public files, in both captures.
    assert.deepEqual(sceneReferencePage(getScene("scene227")), {
        hostPage: "corpus/babylon-lite/lab/lite/scene227.html",
        documentMarkers: true,
        siteRoot: resolve("corpus/babylon-lite/lab"),
        publicDir: "corpus/babylon-lite/lab/public",
    });
    assert.equal(getScene("freeciv").parity?.referenceFrame, 180);
    assert.equal(getScene("freeciv").parity?.maxFullMad, 0.2);
    assert.equal(getScene("freeciv").parity?.maxForegroundMad, 0.2);
    assert.equal(getScene("freeciv").parity?.dawnThresholds, undefined);
    assert.equal(
        getScene("freeciv").parity?.nativeEnvironment?.BBLITE_SCREENSHOT_FRAME,
        "180",
    );
    assert.equal(getScene("sandblox").parity?.referenceFrame, 180);
    assert.equal(getScene("sandblox").parity?.referenceSearch, "?fresh=1");
    assert.equal(getScene("sandblox").parity?.maxFullMad, 0.2);
    assert.equal(getScene("sandblox").parity?.maxForegroundMad, 0.2);
    assert.equal(getScene("minecraft").name, "Voxel Sandbox");
    assert.equal(getScene("minecraft").parity?.referenceFrame, 180);
    assert.equal(
        getScene("minecraft").parity?.nativeEnvironment
            ?.BBLITE_SCREENSHOT_FRAME,
        "180",
    );
    assert.equal(
        getScene("littlest-tokyo").parity?.nativeEnvironment
            ?.BBLITE_SCREENSHOT_FRAME,
        "180",
    );
    assert.equal(getScene("bath-day").parity?.referenceFrame, 180);
    assert.equal(
        getScene("bath-day").parity?.nativeEnvironment?.BBLITE_SCREENSHOT_FRAME,
        "180",
    );
    assert.equal(getScene("bath-day").parity?.maxFullMad, 0.2);
    assert.equal(getScene("bath-day").parity?.maxForegroundMad, 0.2);
    assert.equal(
        getScene("tetris").parity?.nativeEnvironment?.BBLITE_SCREENSHOT_FRAME,
        "181",
    );
    assert.equal(
        getScene("doom").parity?.nativeEnvironment?.BBLITE_SCREENSHOT_FRAME,
        "181",
    );
    assert.equal(
        getScene("quake").parity?.nativeEnvironment?.BBLITE_SCREENSHOT_FRAME,
        "211",
    );
    // A Window realm captures the engine frame the golden freezes.
    assert.equal(
        getScene("quake").parity?.nativeEnvironment
            ?.BBLITE_CAPTURE_ENGINE_FRAMES,
        "1",
    );
    assert.equal(getScene("quake").parity?.maxFullMad, 0.1);
    assert.equal(getScene("quake").parity?.maxForegroundMad, 0.1);
    assert.equal(
        getScene("break-meshes").parity?.nativeEnvironment
            ?.BBLITE_SCREENSHOT_FRAME,
        "181",
    );
    assert.equal(
        getScene("torus-states").parity?.nativeEnvironment
            ?.BBLITE_SCREENSHOT_FRAME,
        "185",
    );
    assert.equal(
        getScene("scene273").parity?.nativeEnvironment?.BBLITE_SCREENSHOT_FRAME,
        "19",
    );
    assert.equal(getScene("scene273").parity?.maxFullMad, 0.001);
    assert.equal(getScene("scene1").parity?.reference.kind, "source");
    assert.throws(() => getScene("missing"), /Unknown scene/);
});

test("spells the measured pose once: the native seek derives from referenceTimeSeconds", () => {
    // 23 entries used to hand-pair referenceTimeSeconds with
    // nativeEnvironment.BBLITE_ANIMATION_SEEK_SECONDS; drift would have
    // split the env var the parity run reads from the
    // referenceTimeSeconds capture --native and diff read, silently. The registry now derives the env var, and this asserts
    // the pairing holds for every entry in both directions.
    let derived = 0;
    for (const scene of scenes) {
        const pose = scene.parity?.referenceTimeSeconds;
        const seek =
            scene.parity?.nativeEnvironment?.BBLITE_ANIMATION_SEEK_SECONDS;
        if (pose === undefined) {
            assert.equal(
                seek,
                undefined,
                `${scene.id} carries a native seek with no referenceTimeSeconds.`,
            );
            continue;
        }
        assert.ok(
            seek !== undefined,
            `${scene.id} pins referenceTimeSeconds=${pose} but derives no native seek.`,
        );
        assert.equal(
            Number(seek),
            pose,
            `${scene.id}: BBLITE_ANIMATION_SEEK_SECONDS='${seek}' disagrees with referenceTimeSeconds=${pose}.`,
        );
        derived += 1;
    }
    // The derivation is live, not vacuous: the registry holds animated
    // scenes.
    assert.ok(derived >= 20, `only ${derived} scenes derive a seek.`);
});

test("fixed browser poses use engine frames independently of Window repaint cadence", () => {
    for (const scene of scenes) {
        const parity = scene.parity;
        if (parity?.referenceFrame === undefined) continue;
        const expected = String(parity.referenceFrame);
        assert.equal(
            parity.nativeEnvironment?.BBLITE_SCREENSHOT_FRAME,
            expected,
            scene.id,
        );
        assert.equal(
            parity.nativeEnvironment?.BBLITE_CAPTURE_ENGINE_FRAMES,
            "1",
            scene.id,
        );
    }
});

test("settled captures wait on the same canvas state natively", () => {
    assert.deepEqual(
        referenceSettleEnvironment({
            key: "streamPhase",
            values: ["idle", "budget-limited"],
            settleMilliseconds: 3000,
        }),
        { BBLITE_CAPTURE_SETTLE: "data-stream-phase=idle|budget-limited;3000" },
    );
    for (const scene of scenes) {
        const settle = scene.parity?.referenceSettle;
        if (settle === undefined) continue;
        assert.equal(scene.parity?.referenceFrame, undefined, scene.id);
        assert.equal(
            scene.parity?.nativeEnvironment?.BBLITE_CAPTURE_SETTLE,
            referenceSettleEnvironment(settle).BBLITE_CAPTURE_SETTLE,
            scene.id,
        );
    }
});

test("registered reference queries belong to measurement environments", () => {
    for (const scene of scenes) {
        const query = scene.parity?.referenceSearch;
        if (query === undefined) continue;
        assert.equal(
            scene.parity?.nativeEnvironment?.BBLITE_LOCATION_SEARCH,
            query || "?",
            scene.id,
        );
        const options = registrySceneCompileOptions(scene);
        assert.equal(options.search, query, scene.id);
        assert.equal(options.initialSearch, "", scene.id);
    }
});

test("derives defaults for an unregistered scene source", () => {
    const source = "artifacts/adhoc-scene.ts";
    mkdirSync("artifacts", { recursive: true });
    writeFileSync(source, "export {};\n");
    try {
        const scene = resolveScene(source);
        assert.equal(scene.id, "adhoc-scene");
        assert.equal(scene.output, "generated/adhoc-scene");
        assert.equal(scene.buildDirectory, "native/build-adhoc-scene-release");
        assert.equal(
            scene.parity?.reference.path,
            "reference/adhoc-scene/babylon-lite-golden.png",
        );
        assert.equal(scene.parity?.maxFullMad, undefined);
        assert.deepEqual(scene.parity?.nativeEnvironment, {
            BBLITE_FRAME_DELTA_MS: String(1000 / 60),
            BBLITE_SCREENSHOT_FRAME: "181",
            BBLITE_CAPTURE_ENGINE_FRAMES: "1",
        });
    } finally {
        rmSync(source, { force: true });
    }
});

test("resolves a registered scene by source path", () => {
    const scene = resolveScene(
        "corpus/babylon-lite/lab/lite/src/lite/scene10.ts",
    );
    assert.equal(scene.id, "scene10");
});

test("an HTML page is a scene source hosting the entry it names", () => {
    const registered = getScene("regression-host-page");
    assert.equal(
        resolveScene("examples/regression-host-page/page.html"),
        registered,
    );
    assert.equal(
        registrySceneCompileOptions(registered).hostPage?.path,
        registered.page?.path,
    );
    assert.deepEqual(sceneReferencePage(registered), {
        hostPage: registered.page?.path,
        documentMarkers: true,
    });
    assert.deepEqual(
        sceneReferencePage({
            ...registered,
            page: {
                path: registered.page!.path,
                root: "examples/regression-host-page",
            },
        }),
        {
            hostPage: registered.page?.path,
            siteRoot: resolve("examples/regression-host-page"),
            documentMarkers: true,
        },
    );
    const page = "artifacts/adhoc-page.html";
    mkdirSync("artifacts", { recursive: true });
    writeFileSync("artifacts/adhoc-page.ts", "export {};\n");
    writeFileSync(
        page,
        '<!doctype html><script type="module" src="./adhoc-page.ts"></script>\n',
    );
    try {
        const scene = resolveScene(page);
        assert.equal(scene.id, "adhoc-page");
        assert.equal(scene.source, "artifacts/adhoc-page.ts");
        assert.deepEqual(scene.page, { path: page });
    } finally {
        rmSync(page, { force: true });
        rmSync("artifacts/adhoc-page.ts", { force: true });
    }
});

test("an ad-hoc page outside the repository keeps its site root and public directory", () => {
    const site = mkdtempSync(resolve(tmpdir(), "bblite-adhoc-"));
    mkdirSync(resolve(site, "src"), { recursive: true });
    writeFileSync(resolve(site, "src/main.ts"), "export {};\n");
    const page = resolve(site, "outside-page.html");
    writeFileSync(
        page,
        '<!doctype html><script type="module" src="/src/main.ts"></script>\n',
    );
    try {
        configureAdHocScenes({ publicDir: resolve(site, "public") });
        const scene = resolveScene(page);
        assert.equal(scene.id, "outside-page");
        assert.equal(resolve(scene.source), resolve(site, "src/main.ts"));
        assert.equal(resolve(scene.publicDir ?? ""), resolve(site, "public"));
        // The page's site serves the same public directory.
        assert.equal(
            resolve(scene.page?.publicDir ?? ""),
            resolve(site, "public"),
        );
        const reference = sceneReferencePage(scene);
        assert.equal(resolve(reference.siteRoot ?? ""), site);
        assert.equal(
            resolve(reference.publicDir ?? ""),
            resolve(site, "public"),
        );
        assert.throws(
            () => resolveScene("regression-host-page"),
            /apply to an ad-hoc source, not registered scene 'regression-host-page'/,
        );
    } finally {
        configureAdHocScenes({});
        rmSync(site, { recursive: true, force: true });
    }
});

test("rejects ad-hoc sources that collide with registered scene ids", () => {
    const source = "artifacts/scene10.ts";
    mkdirSync("artifacts", { recursive: true });
    writeFileSync(source, "export {};\n");
    try {
        assert.throws(
            () => resolveScene(source),
            /derives registered scene id 'scene10'/,
        );
    } finally {
        rmSync(source, { force: true });
    }
});

test("requires explicit recapture for missing curated references", () => {
    const scene = getScene("scene10");
    const missing = resolve("artifacts", "missing-curated-reference.png");
    assert.throws(
        () => validateReferenceCapture(scene, missing, false),
        /Curated reference is missing/,
    );
    assert.doesNotThrow(() => validateReferenceCapture(scene, missing, true));

    const source = "artifacts/reference-policy-adhoc.ts";
    mkdirSync("artifacts", { recursive: true });
    writeFileSync(source, "export {};\n");
    try {
        const adHoc = resolveScene(source);
        assert.doesNotThrow(() =>
            validateReferenceCapture(adHoc, missing, false),
        );
    } finally {
        rmSync(source, { force: true });
    }
});

test("keeps package scene commands registry-driven", () => {
    const packageJson = JSON.parse(readFileSync("package.json", "utf8")) as {
        scripts: Record<string, string>;
    };
    const scriptNames = Object.keys(packageJson.scripts);
    assert.deepEqual(
        scriptNames.filter((name) =>
            /^(?:compile|parity):scene\d+$/.test(name),
        ),
        [],
    );
    // Scene work goes through `npm run scene -- <command>`; the npm
    // aliases are the setup/sweep entry points only, not a second
    // spelling of each scene command.
    assert.deepEqual(
        scriptNames.filter((name) =>
            /^(?:scenes|shaders|upstream):/.test(name),
        ),
        [],
    );
    assert.equal(packageJson.scripts.doctor, "npm run scene -- doctor");
    assert.equal(packageJson.scripts["dev:setup"], "npm run scene -- setup");
    assert.equal(packageJson.scripts.sweep, "npm run scene -- validate all");
    assert.equal(
        packageJson.scripts["status:verify"],
        "npm run build && node dist/src/verify-status.js",
    );
    const sceneCommand = readFileSync("src/scene-command.ts", "utf8");
    const setup = readFileSync("src/development-setup.ts", "utf8");
    assert.match(setup, /process\.env\.BBLITE_CMAKE_GENERATOR \?\? "Ninja"/);
    assert.match(setup, /discoverWindowsBuildTools/);
    assert.match(sceneCommand, /runGeometryOutputDiagnostics/);
    assert.match(
        sceneCommand,
        /`-DBBLITE_DAWN_DIR=\$\{tools\.dawnDirectory\}`/,
    );
    assert.match(
        sceneCommand,
        /`-DBBLITE_LABSOUND_DIR=\$\{tools\.labSoundDirectory\}`/,
    );
    assert.match(
        sceneCommand,
        /`-DBBLITE_RMLUI_DIR=\$\{tools\.rmlUiDirectory\}`/,
    );
    assert.match(
        sceneCommand,
        /compiledSceneReaches\(scene\.output, "audio:engine"\)/,
    );
    assert.match(sceneCommand, /\[audioScenes, 1\]/);
    // The one measured-run spawn hides the native window and runs a
    // measured render as a hidden test pass unless the caller asks for
    // an interaction check (`testPass: false`).
    const nativeRun = readFileSync("src/tooling/native-run.ts", "utf8");
    assert.match(nativeRun, /windowsHide: true/);
    assert.match(
        nativeRun,
        /BBLITE_TEST_PASS: options\.testPass === false \? "0" : "1"/,
    );
});
