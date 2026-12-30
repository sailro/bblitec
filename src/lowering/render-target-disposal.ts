import type { LoweringContext } from "./context.js";

const rttModule = "src/texture/rtt.ts";
const targetModule = "src/engine/render-target.ts";

/**
 * `disposeRenderTarget` and `disposeRenderTargetTexture`. A backend owns a
 * target's GPU allocation, so the native release marks the record and moves
 * the target version; the backend's next target build releases the
 * allocation behind its in-flight frames. A plain target keeps its record,
 * which `buildRenderTarget` allocates again. One the RTT factory made eager
 * with an attachment hook is built once: the hook releases the attachments
 * and the record retires. With the surface protocol (`surface`), the hook is
 * the lifecycle's: it marks the target disposed for later observers and
 * retires replacements still awaiting delivery.
 */
export function lowerRenderTargetDisposal(
    context: LoweringContext,
    surface: boolean,
): string {
    const dispose = context.functionDeclaration(
        rttModule,
        "disposeRenderTargetTexture",
    ).declaration;
    context.assertStatementShapes(
        dispose.body!,
        dispose.body!.statements,
        "disposeRenderTarget(result.rt);",
        "Render-target texture disposal",
    );
    const target = context.functionDeclaration(
        targetModule,
        "disposeRenderTarget",
    ).declaration;
    context.assertStatementShapes(
        target.body!,
        target.body!.statements,
        `
        if (!rt || (rt._eager && !rt._disposeAttachments)) {
            return;
        }
        const color = rt._colorTexture;
        const depth = rt._depthTexture;
        rt._colorTexture = rt._depthTexture = null;
        rt._colorView = rt._depthView = null;
        rt._width = rt._height = 0;
        if (rt._disposeAttachments) {
            rt._disposeAttachments(color, depth);
        } else {
            try {
                color?.destroy();
            } finally {
                if (rt._ownsDepthTexture !== false) {
                    depth?.destroy();
                }
            }
        }
    `,
        "Render-target attachment disposal",
    );
    // Every RTT carries the hook: the eager guard passes and the hook runs.
    const create = context.functionDeclaration(
        rttModule,
        "_createRenderTargetTexture",
    ).declaration;
    context.expectShapeCount(
        create,
        "rt._disposeAttachments = releaseAttachments",
        "RTT attachment ownership hook",
    );
    context.expectShapeCount(
        create,
        "rt._eager = true",
        "RTT eager allocation",
    );
    const release = context.functionDeclaration(
        rttModule,
        "releaseAttachments",
    ).declaration;
    context.assertStatementShapes(
        release.body!,
        release.body!.statements,
        `
        this._disposed = true;
        try {
            if (color) {
                releaseGPUTexture(color);
            }
        } finally {
            if (depth) {
                releaseGPUTexture(depth);
            }
        }
    `,
        "RTT attachment release",
    );
    return `// ${context.provenance(rttModule, "disposeRenderTargetTexture", "releaseAttachments")}
void dispose_render_target_texture(Engine& engine, RenderTargetTexture result) {
    const RenderTargetHandle handle = result.rt;
    // The attachments: a disposed target hands the hook none again.
    const auto release = [&engine, handle] {
        retire_render_target_record(engine, handle);
    };
${
    surface
        ? `    RenderTargetRecord* target = handle_find(engine.render_targets, handle);
    if (!target || target->swapchain || target->retired) return;
    if (!target->lifecycle) target->lifecycle = make_render_target_lifecycle(engine, false);
    const auto lifecycle = target->lifecycle;
    lifecycle->dispose(release);`
        : "    release();"
}
}

// ${context.provenance(targetModule, "disposeRenderTarget")}
void dispose_render_target(Engine& engine, RenderTargetHandle handle) {
    // \`!rt || (rt._eager && !rt._disposeAttachments)\`: no target, or the
    // swapchain's, which only native targets are eager without the hook.
    const RenderTargetRecord* target = handle_find(engine.render_targets, handle);
    if (!target) return;
    if (target->lifecycle)
        dispose_render_target_texture(engine, RenderTargetTexture{handle, {}, {}});
    else
        release_render_target_record(engine, handle);
}
`;
}
