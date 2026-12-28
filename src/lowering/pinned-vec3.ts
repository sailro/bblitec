/** The pinned `Vec3` arithmetic of `src/math`, one generated header for every unit that calls it. */
import type { LoweringContext } from "./context.js";
import { snakeCase } from "../cpp-literals.js";
import {
    lowerObjectComponents,
    lowerPinnedFunction,
    lowerTupleComponents,
    type PinnedFunctionParameter,
} from "./pinned-function-lowerer.js";
import type { PinnedCallSpelling } from "./pinned-numeric-lowerer.js";
import { pinnedHeader } from "./pinned-header.js";

const normalizeTupleModule = "src/math/normalize-vec3-tuple-or-up.ts";

interface PinnedVec3Function {
    readonly module: string;
    readonly operands: readonly (readonly [string, "vec3" | "number"])[];
    readonly returns: "vec3" | "number";
}

const pair = [
    ["a", "vec3"],
    ["b", "vec3"],
] as const;

/** Each function over whole `Vec3` operands, by pinned name; a function follows those it calls. */
export const pinnedVec3Functions = {
    addVec3: {
        module: "src/math/add-vec3.ts",
        operands: pair,
        returns: "vec3",
    },
    subtractVec3: {
        module: "src/math/subtract-vec3.ts",
        operands: pair,
        returns: "vec3",
    },
    crossVec3: {
        module: "src/math/cross-vec3.ts",
        operands: pair,
        returns: "vec3",
    },
    scaleVec3: {
        module: "src/math/scale-vec3.ts",
        operands: [
            ["v", "vec3"],
            ["s", "number"],
        ],
        returns: "vec3",
    },
    dotVec3: {
        module: "src/math/dot-vec3.ts",
        operands: pair,
        returns: "number",
    },
    lengthVec3: {
        module: "src/math/length-vec3.ts",
        operands: [["v", "vec3"]],
        returns: "number",
    },
    normalizeVec3: {
        module: "src/math/normalize-vec3.ts",
        operands: [["v", "vec3"]],
        returns: "vec3",
    },
} as const satisfies Record<string, PinnedVec3Function>;

export type PinnedVec3Name = keyof typeof pinnedVec3Functions;

export const pinnedVec3Include = "#include <bblite/upstream/pinned_vec3.hpp>\n";

/** `normalizeVec3` shares its name with the tuple's `normalize_vec3`. */
function vec3FunctionCpp(name: PinnedVec3Name): string {
    return name === "normalizeVec3" ? "normalize_vec3_object" : snakeCase(name);
}

/** How a caller spells one of the family. */
export function pinnedVec3Call(
    name: PinnedVec3Name,
    args: readonly string[],
): string {
    return `bbl::upstream::${vec3FunctionCpp(name)}(${args.join(", ")})`;
}

/** The spellings a pinned body calling these functions takes, by pinned name. */
export function pinnedVec3Calls(
    ...names: readonly PinnedVec3Name[]
): [string, PinnedCallSpelling][] {
    return names.map((name) => [name, (args) => pinnedVec3Call(name, args)]);
}

/** How a pinned body reaching `normalizeVec3TupleOrUp` spells the call. */
export function normalizeVec3Call(args: readonly string[]): string {
    return `upstream::normalize_vec3(${args.join(", ")})`;
}

function lowerVec3Function(
    context: LoweringContext,
    name: PinnedVec3Name,
): string {
    const { module, operands, returns }: PinnedVec3Function =
        pinnedVec3Functions[name];
    return lowerPinnedFunction(
        context,
        module,
        name,
        operands.map(([pinned, kind]): PinnedFunctionParameter => ({
            pinned,
            kind,
            cpp: pinned,
        })),
        {
            cppName: vec3FunctionCpp(name),
            inline: true,
            calls: new Map(pinnedVec3Calls("lengthVec3")),
            returns:
                returns === "number"
                    ? "double"
                    : {
                          type: "bbl::Vec3d",
                          value: (lowerer, expression) =>
                              `bbl::Vec3d{${lowerObjectComponents(
                                  context,
                                  lowerer,
                                  expression ??
                                      context.contractError(
                                          context.functionDeclaration(
                                              module,
                                              name,
                                          ).declaration,
                                          `Expected pinned ${name} to return a value.`,
                                      ),
                                  ["x", "y", "z"],
                              ).join(", ")}}`,
                      },
        },
    );
}

/** The header: the tuple normalization, and the functions over `Vec3`. */
export function pinnedVec3Header(context: LoweringContext): string {
    const normalizeTuple = lowerPinnedFunction(
        context,
        normalizeTupleModule,
        "normalizeVec3TupleOrUp",
        [
            { pinned: "x", kind: "number", cpp: "x" },
            { pinned: "y", kind: "number", cpp: "y" },
            { pinned: "z", kind: "number", cpp: "z" },
            {
                pinned: "epsilon",
                kind: "number",
                cpp: "epsilon",
                pinnedDefault: true,
            },
        ],
        {
            cppName: "normalize_vec3",
            inline: true,
            calls: new Map(),
            returns: {
                // `std::array<double, 3>`, not `js::Tuple<3>`: the pinned
                // bodies that call this bind its result as a fixed tuple
                // and index it, and a scene-facing call wraps it in the
                // JavaScript array identity at the call site instead --
                // which is where that identity actually matters.
                type: "std::array<double, 3>",
                value: (lowerer, expression) =>
                    `std::array<double, 3>{${lowerTupleComponents(
                        context,
                        lowerer,
                        expression,
                        {
                            arity: 3,
                            at: context.functionDeclaration(
                                normalizeTupleModule,
                                "normalizeVec3TupleOrUp",
                            ).declaration,
                        },
                    ).join(", ")}}`,
            },
        },
    );
    const names = Object.keys(pinnedVec3Functions) as PinnedVec3Name[];
    return pinnedHeader(
        [
            "<bblite/runtime.hpp>",
            "<bblite/js_data.hpp>",
            "",
            "<array>",
            "<cmath>",
        ],
        `
${[normalizeTuple, ...names.map((name) => lowerVec3Function(context, name))].join("\n\n")}
`,
    );
}
