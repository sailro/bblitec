import ts from "typescript";
import { type LoweringContext, sharedPinnedContext } from "./context.js";

const CUBE_TEXTURE_MODULE = "src/texture/cube-texture.ts";

/** The face file extension the pinned `loadCubeTexture` uses when its caller names none. */
export function defaultCubeFaceExtension(
    context: LoweringContext = sharedPinnedContext(),
): string {
    const { file, declaration } = context.functionDeclaration(
        CUBE_TEXTURE_MODULE,
        "loadCubeTexture",
    );
    const extension = declaration.parameters.find(
        (parameter) =>
            ts.isIdentifier(parameter.name) && parameter.name.text === "ext",
    )?.initializer;
    if (!extension)
        context.contractError(
            declaration,
            "Expected a defaulted cube face extension.",
        );
    return context.stringValue(extension, file);
}
