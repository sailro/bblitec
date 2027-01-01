import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { PNG } from "pngjs";
import { parseDataUrl } from "../src/data-url.js";
import { hostPageCompileOptions, readHostPage } from "../src/host-page.js";
import { compileIrSource } from "../src/ir/compile.js";
import { runRmlUiFixtures, type RmlUiSuiteFixture } from "./native-fixture.js";

// One build for both suites' UI units: every UI feature a fixture reaches.
const options = {
    imageDecoder: true,
    macros: {
        BBLITE_WORKERS: 1,
        BBLITE_HAS_DOM_INPUT: 1,
        BBLITE_OFFSCREEN_SURFACES: 1,
        BBLITE_UI_INLINE_SVG: 1,
        BBLITE_UI_SVG_IMAGES: 1,
    },
} as const;

type Colour = readonly [number, number, number, number];
/** An image of one colour a fixture reads from `artifacts/<name>`. */
interface Image {
    readonly file: string;
    readonly width: number;
    readonly height: number;
    readonly colour: Colour;
}

function image(
    file: string,
    width: number,
    height: number,
    colour: Colour,
): Image {
    return { file, width, height, colour };
}

function writeImages(name: string, images: readonly Image[]): string {
    const directory = resolve("artifacts", name);
    for (const { file, width, height, colour } of images) {
        const png = new PNG({ width, height });
        for (let at = 0; at < png.data.length; at += 4)
            png.data.set(colour, at);
        mkdirSync(dirname(join(directory, file)), { recursive: true });
        writeFileSync(join(directory, file), PNG.sync.write(png));
    }
    return directory;
}

test("retained UI documents built through the native interface", async (t) => {
    writeImages("ui-border-image", [
        image("frame4px.png", 12, 12, [240, 120, 60, 128]),
    ]);
    const names = [
        "ui-aspect-ratio",
        "ui-border-image",
        "ui-box-shadow-animation",
        "ui-canvas-rectangle",
        "ui-canvas-stacking",
        "ui-canvas-text",
        "ui-checkbox",
        "ui-color-input",
        "ui-colour-interpolation",
        "ui-computed-custom-properties",
        "ui-control-scheme",
        "ui-control-spacing",
        "ui-disabled",
        "ui-floats",
        "ui-font-keywords",
        "ui-grid-areas",
        "ui-grid-column",
        "ui-grid-relative-lengths",
        "ui-grid-tracks",
        "ui-hidden",
        "ui-hover",
        "ui-implicit-grid",
        "ui-line-clamp",
        "ui-link-activation",
        "ui-media-input",
        "ui-media-motion",
        "ui-placeholder-cursor",
        "ui-presentation",
        "ui-range-parts",
        "ui-shrink-to-fit",
        "ui-stacking-order",
        "ui-textarea-resize",
        "ui-wrap",
    ];
    await runRmlUiFixtures(
        t,
        "ui-fixtures",
        names.map((name) => ({ name })),
        options,
    );
});

/** A fixture's program: `ui-programs/<name>.ts`, or the page `<name>.html` naming its entry. */
interface ProgramFixture {
    readonly name: string;
    readonly page?: boolean;
    readonly images?: readonly Image[];
}

const opaque = (red: number, green: number, blue: number): Colour => [
    red,
    green,
    blue,
    255,
];

const programs: readonly ProgramFixture[] = [
    { name: "ui-animation-duration" },
    { name: "ui-animation-fill" },
    {
        name: "ui-attributes",
        images: [image("tile.png", 4, 4, opaque(255, 255, 255))],
    },
    { name: "ui-background-keywords" },
    { name: "ui-call-receivers" },
    { name: "ui-computed-transform" },
    { name: "ui-document-roots" },
    { name: "ui-easing" },
    { name: "ui-element-writes" },
    { name: "ui-generated-content" },
    { name: "ui-grid-sheet-removal" },
    {
        name: "ui-image-source",
        page: true,
        images: ["tile.png", "tall.png"].map((file) =>
            image(file, 2, 2, opaque(255, 255, 255)),
        ),
    },
    { name: "ui-important" },
    { name: "ui-inherit" },
    { name: "ui-next-update" },
    { name: "ui-optional-calls", page: true },
    { name: "ui-overlay-fade", page: true },
    { name: "ui-registration-boundaries" },
    {
        name: "ui-runtime-image-src",
        images: [
            image("assets/ui/red.png", 4, 4, opaque(255, 0, 0)),
            image("assets/ui/green.png", 4, 4, opaque(0, 255, 0)),
            image("assets/ui/blue.png", 4, 4, opaque(0, 0, 255)),
        ],
    },
    { name: "ui-selector" },
    { name: "ui-space-colors" },
    { name: "ui-style-methods" },
    { name: "ui-stylesheet-arguments" },
    { name: "ui-svg" },
    { name: "ui-svg-background" },
    { name: "ui-transition-delays" },
    { name: "ui-vertical-align" },
    {
        name: "ui-video",
        images: [image("poster.png", 40, 20, opaque(0, 200, 0))],
    },
    { name: "ui-whitespace-layout", page: true },
];

/** The fixture with its program compiled, its images and inline assets written for its run. */
function compileProgram({
    name,
    page,
    images = [],
}: ProgramFixture): RmlUiSuiteFixture {
    const directory = writeImages(name, images);
    const path = `test/fixtures/ui-programs/${name}`;
    const entry = page
        ? hostPageCompileOptions(readHostPage({ path: `${path}.html` }))
        : { fileName: resolve(`${path}.ts`) };
    const { cpp, manifest, assetPayloads } = compileIrSource(
        readFileSync(entry.fileName!, "utf8"),
        { ...entry, ...(images.length > 0 ? { publicDir: directory } : {}) },
    );
    for (const { source, output } of manifest.assets) {
        const payload = parseDataUrl(assetPayloads.get(source) ?? "");
        if (!payload) continue;
        mkdirSync(directory, { recursive: true });
        writeFileSync(join(directory, output), payload.bytes);
    }
    return { name, program: { cpp, features: manifest.features } };
}

test("retained UI documents built by generated programs", async (t) => {
    await runRmlUiFixtures(
        t,
        "ui-program-fixtures",
        programs.map(compileProgram),
        options,
    );
});
