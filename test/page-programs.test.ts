import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { hostPageCompileOptions, readHostPage } from "../src/host-page.js";
import { compileIrSource } from "../src/ir/compile.js";
import { emitUpstreamGenerated } from "../src/upstream-lower.js";
import { cppFunction, runRmlUiFixture } from "./native-fixture.js";

interface PageProgram {
    /** The program under `test/fixtures`; none where the fixture builds its page itself. */
    readonly entry?: string;
    readonly title?: string;
    /** The host page whose classic scripts run before the entry. */
    readonly page?: string;
    readonly macros?: Readonly<Record<string, 0 | 1>>;
    readonly prepare?: (directory: string) => void;
}

const file = { BBLITE_HAS_BROWSER_FILE: 1 } as const;
const objects = { BBLITE_WEB_OBJECTS: 1 } as const;

/** Each `<name>-check.cpp` hosts its page: a realm, or a hidden Window it drives with input. */
const PROGRAMS: Readonly<Record<string, PageProgram>> = {
    "display-scale": {},
    "dom-programs": { entry: "dom-programs/index.ts", macros: objects },
    "dom-input": { entry: "window-programs/dom-input.ts", macros: objects },
    "dom-transition-events": {
        entry: "window-programs/dom-transition-events.ts",
    },
    "dom-drag-events": {
        macros: file,
        prepare: (directory) =>
            writeFileSync(join(directory, "payload.txt"), "hello"),
    },
    "element-lifetime": {
        entry: "window-programs/element-lifetime.ts",
        macros: { ...file, ...objects },
    },
    "engine-start-rejection": {
        entry: "window-programs/engine-start-rejection.ts",
    },
    "file-selection": {
        entry: "window-programs/file-selection.ts",
        macros: { ...file, ...objects },
    },
    "gpu-adapter-interface": {
        entry: "window-programs/gpu-adapter-interface.ts",
        macros: { ...file, ...objects },
    },
    "implicit-engine-canvas": {
        entry: "window-programs/implicit-engine-canvas.ts",
        macros: { ...file, ...objects },
    },
    "media-query": { entry: "window-programs/media-query.ts" },
    "mutation-observer": { entry: "window-programs/mutation-observer.ts" },
    "page-startup": {
        entry: "page-startup/entry.ts",
        page: "page-startup/page.html",
    },
    "pointer-capture-window": {
        entry: "window-programs/pointer-capture-window.ts",
        macros: objects,
    },
    "runtime-selectors-window": {
        entry: "window-programs/runtime-selectors-window.ts",
    },
    "touch-events": {
        entry: "window-programs/touch-events.ts",
        macros: objects,
    },
    "window-services": {
        entry: "window-programs/window-services.ts",
        title: "Window services fixture",
        macros: objects,
    },
    "window-surfaces": {},
    "window-targets": { entry: "window-programs/window-targets.ts" },
};

/** The generated scene runtime's own functions a page host links. */
const sceneRuntime = [
    "void focus_canvas(",
    "void on_visibility_change(",
    "void off_visibility_change(",
];

for (const [name, program] of Object.entries(PROGRAMS))
    test(`the ${name} page runs in its native host`, (t) => {
        const directory = resolve("artifacts", name);
        mkdirSync(directory, { recursive: true });
        if (program.entry) {
            const fileName = resolve("test/fixtures", program.entry);
            const { cpp } = compileIrSource(
                readFileSync(fileName, "utf8"),
                program.page
                    ? hostPageCompileOptions(
                          readHostPage({
                              path: resolve("test/fixtures", program.page),
                          }),
                      )
                    : {
                          fileName,
                          ...(program.title ? { title: program.title } : {}),
                      },
            );
            writeFileSync(join(directory, "program.hpp"), cpp);
        }
        const scene = readFileSync("src/lowering/scene-lowerer.ts", "utf8");
        writeFileSync(
            join(directory, "scene.hpp"),
            `namespace bbl {\n${sceneRuntime
                .map((signature) => cppFunction(scene, signature))
                .join("\n")}\n}\n`,
        );
        program.prepare?.(directory);
        emitUpstreamGenerated(directory, ["core", "backend:sdl"]);
        runRmlUiFixture(t, name, {
            macros: {
                BBLITE_WORKERS: 1,
                BBLITE_OFFSCREEN_SURFACES: 1,
                BBLITE_HAS_DOM_INPUT: 1,
                BBLITE_HAS_PBR_RENDERER: 0,
                BBLITE_HAS_SDL_GPU: 1,
                BBLITE_HAS_DAWN: 0,
                ...program.macros,
            },
            includeDirectories: [join(directory, "upstream/include")],
        });
    });
