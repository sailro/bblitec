import { sharedPinnedContext } from "../../lowering/context.js";

/**
 * Why `resizeEngine` runs nothing natively, read off the pin once: the
 * render loop calls it at the head of every frame, and it only resizes each
 * surface from its canvas.
 */
let resizeEngineAnchored = false;
function assertPinnedResizeEngine(): void {
    if (resizeEngineAnchored) return;
    const context = sharedPinnedContext();
    const module = "src/engine/engine.ts";
    const { declaration: start } = context.functionDeclaration(
        module,
        "startEngine",
    );
    context.expectShapeCount(
        start,
        "resizeEngine(engine)",
        "startEngine per-frame resize",
    );
    const { declaration: resize } = context.functionDeclaration(
        module,
        "resizeEngine",
    );
    context.assertStatementShapes(
        resize,
        resize.body!.statements,
        "for (const surface of engine.surfaces) { resizeSurface(surface); }",
        "resizeEngine surface resize",
    );
    resizeEngineAnchored = true;
}

/**
 * `resizeEngine(engine)` (and `resizeSurface`), as both pipelines spell it:
 * nothing, since native frame loops already refresh every surface's extent
 * from its window (`assertPinnedResizeEngine`); with workers, the installed
 * resize a cap write needs.
 */
export function resizeEngineCpp(engine: string, workers: boolean): string {
    assertPinnedResizeEngine();
    return workers ? `bbl::resize_engine(${engine})` : "";
}
