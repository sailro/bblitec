import ts from "typescript";
import type { LoweringContext } from "./context.js";
import {
    PinnedNumericLowerer,
    type PinnedBinding,
} from "./pinned-numeric-lowerer.js";

/**
 * A frame-graph task's own normalized-to-pixel viewport arithmetic, as one
 * native resolver: the locals the pinned scope declares, in order, and the
 * four expressions it sets the rectangle from. The tasks round differently,
 * so each resolver is lowered from its own scope.
 */
export function pixelViewportResolverCpp(
    context: LoweringContext,
    site: {
        cppName: string;
        scope: ts.FunctionDeclaration;
        /** What the pinned scope calls the normalized viewport and its target. */
        viewport: string;
        target: string;
        locals: readonly string[];
        rectangle: readonly ts.Expression[];
    },
): string {
    const scalar = (cpp: string): PinnedBinding => ({ cpp, type: "scalar" });
    const lowerer = new PinnedNumericLowerer(site.scope.getSourceFile(), {
        calls: new Map(),
        bindings: new Map([
            ...["x", "y", "width", "height"].map(
                (lane) =>
                    [
                        `${site.viewport}.${lane}`,
                        scalar(`viewport.${lane}`),
                    ] as const,
            ),
            [`${site.target}._width`, scalar("target_width")] as const,
            [`${site.target}._height`, scalar("target_height")] as const,
            ...site.locals.map((name) => [name, scalar(name)] as const),
        ]),
    });
    if (site.rectangle.length !== 4)
        context.contractError(
            site.scope,
            "Expected a pixel viewport's four lanes.",
        );
    return `PixelViewport ${site.cppName}(
    const NormalizedViewport& viewport,
    std::uint32_t target_width,
    std::uint32_t target_height) {
${site.locals
    .map(
        (name) =>
            `    const double ${name} = ${lowerer.expression(context.variableInitializer(site.scope, name))};`,
    )
    .join("\n")}
    return PixelViewport{
${site.rectangle
    .map(
        (lane) =>
            `        static_cast<std::int32_t>(${lowerer.expression(lane)}),`,
    )
    .join("\n")}
    };
}`;
}
