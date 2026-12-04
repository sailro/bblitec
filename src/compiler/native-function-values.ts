import ts from "typescript";
import type { DataType } from "./data-types.js";
import type { LoweringServices } from "./lowering-services.js";
import { resolvedSymbol } from "./symbols.js";
import type { Value } from "./types.js";

type Context = Pick<
    LoweringServices,
    | "checker"
    | "callbackIdentity"
    | "dataTypes"
    | "dataLowerer"
    | "reachJsData"
    | "fail"
>;

/** Builtin function objects share declaration identity and typed native calls. */
export function nativeFunctionValue(
    context: Context,
    access: ts.Expression,
    type: DataType<"function">,
    body: string,
    identityDeclaration?: ts.Declaration,
): Value {
    const symbol = resolvedSymbol(context.checker, access);
    const declaration =
        identityDeclaration ??
        symbol?.declarations?.find(ts.isFunctionDeclaration) ??
        symbol?.valueDeclaration;
    if (!declaration)
        return context.fail(
            access,
            "Builtin function has no resolved library declaration.",
        );
    context.reachJsData();
    const parameters = type.parameters.map(
        (parameter, index) =>
            `${context.dataTypes.cppType(parameter)} argument_${index}`,
    );
    return context.dataLowerer.leafValue(
        `${context.dataTypes.cppType(type)}{${context.callbackIdentity(declaration, undefined)}u, ` +
            `[](${parameters.join(", ")}) -> ${type.result ? context.dataTypes.cppType(type.result) : "void"} { ${body} }}`,
        type,
    );
}
