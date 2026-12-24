import test from "node:test";
import { join, resolve } from "node:path";
import { emitUpstreamGenerated } from "../src/upstream-lower.js";
import { runRmlUiFixture } from "./native-fixture.js";

for (const [name, description] of [
    [
        "window-repaint-receipts",
        "Window repaint receipts keep the completed UI and canvas through slow callbacks and retries",
    ],
    [
        "window-rendering-updates",
        "capture frames wait for the Window display only for changes or due time-driven work",
    ],
    [
        "window-swapchain-pacing",
        "live visible canvases pace from the swapchain without compositor-clock ticks and fall back on freeze, minimize or budgets",
    ],
] as const) {
    test(description, (t) => {
        const output = resolve("artifacts", name);
        emitUpstreamGenerated(output, ["core", "backend:sdl"]);
        runRmlUiFixture(t, name, {
            macros: {
                BBLITE_HAS_ENGINE: name === "window-rendering-updates" ? 0 : 1,
                BBLITE_WORKERS: 1,
                BBLITE_OFFSCREEN_SURFACES: 1,
                BBLITE_HAS_DOM_INPUT: 1,
                BBLITE_HAS_PBR_RENDERER: 0,
                BBLITE_HAS_SDL_GPU: 1,
                BBLITE_HAS_DAWN: 0,
            },
            includeDirectories: [join(output, "upstream/include")],
        });
    });
}
