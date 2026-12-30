/**
 * Translates pinned functions with ordered parameter contracts, explicit
 * storage bindings and source-validated specializations. Arithmetic and
 * statement semantics belong to PinnedNumericLowerer.
 */
import ts from "typescript";
import { doubleCpp, doubleLiteral } from "../cpp-literals.js";
import type { LoweringContext } from "./context.js";
import {
    CPP_ELEMENT,
    CPP_RECORD,
    CPP_SCALAR,
    cppFixedArray,
    cppVector,
} from "./cpp-types.js";
import {
    absentBinding,
    type PinnedBinding,
    PinnedNumericLowerer,
    type PinnedNumericScope,
} from "./pinned-numeric-lowerer.js";
import { sameSource } from "../compiler/syntax.js";

/** Scalar member bindings for a pinned Vec3 and its native storage. */
export function vec3MemberBindings(
    pinned: string,
    cpp: string | ((axis: "x" | "y" | "z", index: number) => string) = pinned,
): [string, PinnedBinding][] {
    return (["x", "y", "z"] as const).map((axis, index) => [
        `${pinned}.${axis}`,
        {
            cpp: typeof cpp === "string" ? `${cpp}.${axis}` : cpp(axis, index),
            type: "scalar",
        },
    ]);
}

/** Native storage replacing one validated top-level pinned initializer. */
interface PinnedLocalStorage {
    pinned: string;
    initializer: string;
    binding: PinnedBinding;
    declaration?: string;
}

/** Select one top-level source guard while retaining the surrounding statements. */
interface PinnedFunctionArm {
    condition: string;
    arm: "then" | "else";
}

/** JavaScript's global `Infinity`, which is a name and no literal. */
function isInfinity(expression: ts.Expression): boolean {
    return ts.isIdentifier(expression) && expression.text === "Infinity";
}

function functionStatements(
    context: LoweringContext,
    declaration: ts.FunctionDeclaration,
    selected: PinnedFunctionArm | undefined,
): readonly ts.Statement[] {
    const statements = declaration.body!.statements;
    if (!selected) return statements;
    const guards = statements.filter(
        (statement): statement is ts.IfStatement =>
            ts.isIfStatement(statement) &&
            context.expressionMatchesShape(
                statement.expression,
                selected.condition,
            ),
    );
    const guard = guards[0];
    if (
        guards.length !== 1 ||
        !guard ||
        !ts.isBlock(guard.thenStatement) ||
        !guard.elseStatement ||
        !ts.isBlock(guard.elseStatement)
    ) {
        return context.contractError(
            declaration,
            `Expected one pinned '${selected.condition}' guard with two block arms.`,
        );
    }
    const arm =
        selected.arm === "then" ? guard.thenStatement : guard.elseStatement;
    return statements.flatMap((statement) =>
        statement === guard ? [...arm.statements] : [statement],
    );
}

/** One pinned parameter: its pinned name, its annotation, its C++ name. */
export interface PinnedFunctionParameter {
    pinned: string;
    /**
     * `number`/`boolean` are JavaScript scalars and become `double`/`bool`;
     * `mat4` is the pin's `Mat4Storage` and becomes an f32 array reference,
     * so every store through it rounds where the pin's store does, and
     * `mat4F64` the same storage at the F64 width `allocateMat4()` hands
     * out under high-precision matrices, where a store goes through
     * unrounded. `matrix` is a `Float32Array` the body only reads — the
     * fixed matrix by const reference, which is what the shadow family's
     * own `Float32Array` parameters are. `vec3` is the pin's `Vec3` record,
     * read member-wise through the translator's own record shape.
     */
    kind:
        | "number"
        | "index"
        | "boolean"
        | "mat4"
        | "mat4F64"
        | "matrix"
        | "mat4Const"
        | "numberArray"
        | "numberList"
        | "u32Buffer"
        | "f32Buffer"
        | "vec3"
        | "string"
        | "record";
    /**
     * The emitted C++ parameter name. Usually the pinned name; different
     * where C++ forbids it (`near`/`far` are Windows macro names).
     */
    cpp: string;
    /**
     * The annotation to check, where the kind's own is not what the pin
     * spells. `Uint32Array` and `Float32Array` both bind a typed buffer the
     * body stores through, and the kind is what decides the store's width;
     * the annotation is what proves the pin still spells it that way.
     */
    annotation?: string;
    /**
     * The binding to give the body, where the kind's default is not it.
     *
     * A record parameter is the case: the translator reads scalars, and a
     * pinned body that takes a whole object reads named members off it. The
     * caller owns those spellings because it owns the native record they
     * land on.
     */
    binding?: PinnedBinding;
    /**
     * Override the C++ reference type while retaining the kind's numeric
     * binding. Required for records; also supports templated matrix storage.
     */
    cppType?: string;
    /**
     * Bind a caller-typed (`cppType`) parameter by MUTABLE reference. A
     * pinned body that writes its own parameter's members -- a stepper
     * advancing the animation it was handed -- or stores through a
     * caller-typed matrix needs the storage it writes to be the caller's,
     * which a const binding would refuse at the store.
     */
    mutableRecord?: boolean;
    /**
     * Carry the pin's OWN default initializer through as the C++ default
     * argument.
     *
     * A defaulted pinned parameter is a value every caller that omits it
     * supplies, so a port that dropped the default would either refuse
     * those callers or restate the number beside them --
     * `normalizeVec3(x, y, z)` is the pin's own three-argument spelling in
     * `detailed-picking.ts` and `picking-helpers.ts`, and `1e-10` is not
     * this port's to retype. Only a numeric or boolean literal or `Infinity` is accepted,
     * because a defaulted expression is a body the translator has not been
     * given.
     */
    pinnedDefault?: true;
    /**
     * The C++ default argument of a parameter the pin's callers may omit,
     * for an `optional` one whose native type spells the absence itself.
     */
    cppDefault?: string;
    /**
     * A pinned OPTIONAL parameter the reached slice never supplies.
     *
     * It contributes no C++ parameter and binds statically absent, so the
     * arm the pin guards on it does not translate -- which is the whole
     * reason: `populateDetailedMeshInfo`'s `deformTriangle` reaches the
     * deformed-vertex module behind it, and no scene composes a detailed
     * pick of a skinned or morphed mesh. The pinned parameter's name,
     * annotation and `?` are all still asserted, so the pin cannot move
     * the seam silently; only what is behind the guard goes untranslated.
     */
    absent?: true;
    /** Compile-time parameter binding; no native argument is emitted. */
    specialized?: true;
    /** Require the pinned parameter to retain this numeric default. */
    defaultValue?: number;
    /** Require an optional parameter even when this specialization supplies it. */
    optional?: true;
}

const parameterKinds: Readonly<
    Record<
        PinnedFunctionParameter["kind"],
        {
            annotation: string;
            bindingType: PinnedBinding["type"];
            declare: (cpp: string) => string;
        }
    >
> = {
    number: {
        annotation: "number",
        bindingType: "scalar",
        declare: (cpp) => `${CPP_SCALAR.number} ${cpp}`,
    },
    index: {
        annotation: "number",
        bindingType: "index",
        declare: (cpp) => `${CPP_ELEMENT.i64} ${cpp}`,
    },
    boolean: {
        annotation: "boolean",
        bindingType: "bool",
        declare: (cpp) => `${CPP_SCALAR.boolean} ${cpp}`,
    },
    mat4: {
        annotation: "Mat4Storage",
        bindingType: "f32",
        declare: (cpp) => `${cppFixedArray("f32", 16)}& ${cpp}`,
    },
    mat4F64: {
        annotation: "Mat4Storage",
        bindingType: "f64-buffer",
        declare: (cpp) => `${cppFixedArray("f64", 16)}& ${cpp}`,
    },
    matrix: {
        annotation: "Float32Array",
        bindingType: "f32",
        declare: (cpp) => `const ${cppFixedArray("f32", 16)}& ${cpp}`,
    },
    // `Mat4` is the pin's own alias for the same storage, and
    // `ArrayLike<number>` is how `mat4Determinant3` spells "a matrix or a
    // raw glTF `node.matrix`". Both are read-only here, so both land on the
    // const reference `matrix` does -- they are separate kinds because the
    // annotation is what gets checked, and checking the wrong one would
    // accept a pin that swapped them.
    mat4Const: {
        annotation: "Mat4",
        bindingType: "f32",
        declare: (cpp) => `const ${cppFixedArray("f32", 16)}& ${cpp}`,
    },
    numberArray: {
        annotation: "ArrayLike<number>",
        bindingType: "f32",
        declare: (cpp) => `const ${cppFixedArray("f32", 16)}& ${cpp}`,
    },
    // A plain `number[]` the body only reads, at the pin's own double
    // width: a growable vector by default, or the fixed length a caller
    // that validated one (the `.babylon` pivot bake's sixteen-cell
    // matrix) states through `cppType`.
    numberList: {
        annotation: "number[]",
        bindingType: "f64-buffer",
        declare: (cpp) => `const ${cppVector("f64")}& ${cpp}`,
    },
    // A typed buffer the body indexes and stores through, sized by its
    // caller rather than fixed at sixteen. The store's width is the kind's:
    // `u32Buffer` rounds where the pin's `Uint32Array` store rounds, and
    // `f32Buffer` where its `Float32Array` store does.
    u32Buffer: {
        annotation: "Uint32Array",
        bindingType: "u32",
        declare: (cpp) => `${cppVector("u32")}& ${cpp}`,
    },
    f32Buffer: {
        annotation: "Float32Array",
        bindingType: "f32",
        declare: (cpp) => `${cppVector("f32")}& ${cpp}`,
    },
    // The pin's `{x, y, z}` record: `v.x` resolves through the translator's
    // own record shape, so no caller lists the members.
    vec3: {
        annotation: CPP_RECORD.vec3.annotation,
        bindingType: "vec3",
        declare: (cpp) => `const bbl::${CPP_RECORD.vec3.storage}& ${cpp}`,
    },
    // A JavaScript string the body reads, compares and composes messages
    // from.
    string: {
        annotation: "string",
        bindingType: "string",
        declare: (cpp) => `const std::string& ${cpp}`,
    },
    // A record the body reads named members off. The caller supplies both
    // the annotation and the C++ type, because it owns the native record the
    // members land on -- this table stays free of any one feature's names.
    record: {
        annotation: "",
        bindingType: "scalar",
        declare: (cpp) => `const auto& ${cpp}`,
    },
};

/**
 * The elements of a pinned tuple return, lowered through the caller's
 * translator.
 *
 * The array-literal twin of `lowerObjectComponents`: unwrap, assert the
 * literal, assert the arity, lower each element. `insideF32` takes the
 * `new F32([...])` the matrix writers return; the callers keep their own
 * `std::array<...>{...}` wrapper, because the two spell their braces
 * differently and the components are what they share.
 */
export function lowerTupleComponents(
    context: LoweringContext,
    lowerer: PinnedNumericLowerer,
    expression: ts.Expression | undefined,
    options: {
        arity: number;
        at: ts.Node;
        insideF32?: boolean;
        cast?: string;
    },
): string[] {
    let returned = expression
        ? context.unwrapExpression(expression)
        : undefined;
    if (options.insideF32) {
        if (
            !returned ||
            !ts.isNewExpression(returned) ||
            !ts.isIdentifier(returned.expression) ||
            returned.expression.text !== "F32" ||
            returned.arguments?.length !== 1
        ) {
            return context.contractError(
                options.at,
                "Expected the pinned body to return `new F32([...])`.",
            );
        }
        returned = context.unwrapExpression(returned.arguments[0]!);
    }
    if (!returned || !ts.isArrayLiteralExpression(returned)) {
        return context.contractError(
            options.at,
            "Expected the pinned body to return an array literal.",
        );
    }
    if (returned.elements.length !== options.arity) {
        return context.contractError(
            options.at,
            `Expected ${options.arity} element(s), found ` +
                `${returned.elements.length}.`,
        );
    }
    return returned.elements.map((element) => {
        const lowered = lowerer.expression(element);
        return options.cast ? `${options.cast}(${lowered})` : lowered;
    });
}

/**
 * The named components of a pinned vector object literal, each lowered
 * through the caller's translator, in the caller's field order. A field the
 * pin stops writing fails by name instead of leaving a default-constructed
 * member behind. (The splat lowerer keeps its own stricter walk, which also
 * refuses fields outside the order.)
 */
export function lowerObjectComponents(
    context: LoweringContext,
    lowerer: PinnedNumericLowerer,
    argument: ts.Expression,
    names: readonly string[],
): string[] {
    const literal = context.unwrapExpression(argument);
    if (!ts.isObjectLiteralExpression(literal)) {
        context.contractError(
            argument,
            "Expected a pinned vector object literal.",
        );
    }
    return names.map((name) =>
        lowerer.expression(context.propertyInitializer(literal, name)),
    );
}

/**
 * Pinned storage annotations widened in Babylon Lite 1.48.0 so matrix
 * writers accept both F32 and F64 typed arrays directly (and inputs also
 * accept branded `Mat4`).
 */
export const MAT4_BUFFER_ANNOTATION = "Float32Array | Float64Array";
export const MAT4_INPUT_ANNOTATION = "Mat4 | Float32Array | Float64Array";

/**
 * The pinned matrix multiply translated whole, shared by the render plan
 * and the glTF loader so one pinned declaration has one translation. Its
 * `Mat4Storage` parameters accept F32- or F64-backed storage upstream;
 * the input storage can be an array or a PAL uniform pointer, containing
 * f32 or f64 lanes. The body's reads widen to double for both, so the
 * operand containers are template parameters. Signature adaptation uses
 * the same parameter contracts and body lowering as other pinned
 * functions.
 *
 * The target storage is the caller's choice between the two widths the
 * pin's own `allocateMat4()` hands out: `f32` (the default Float32Array,
 * which every GPU consumer takes) stores through `static_cast<float>`,
 * and `f64` (the Float64Array storage the same writer accepts) stores the
 * product unrounded -- the arm a composition kept at double width until
 * its consumer subtracts an eye from it needs.
 */
export function lowerMat4MultiplyWriterCpp(
    context: LoweringContext,
    target: "f32" | "f64" | "view" = "f32",
): string {
    return lowerPinnedFunction(
        context,
        "src/math/multiply-mat4-into-buffer.ts",
        "multiplyMat4IntoBuffer",
        [
            {
                pinned: "dst",
                kind: target === "f64" ? "mat4F64" : "mat4",
                annotation: MAT4_BUFFER_ANNOTATION,
                cpp: "dst",
                ...(target === "view"
                    ? { cppType: "js::F32Array", mutableRecord: true }
                    : {}),
            },
            { pinned: "d", kind: "index", cpp: "d" },
            {
                pinned: "a",
                kind: "mat4",
                annotation: MAT4_INPUT_ANNOTATION,
                cpp: "a",
                cppType: "MatA",
            },
            { pinned: "i", kind: "index", cpp: "i" },
            {
                pinned: "b",
                kind: "mat4",
                annotation: MAT4_INPUT_ANNOTATION,
                cpp: "b",
                cppType: "MatB",
            },
            { pinned: "j", kind: "index", cpp: "j" },
        ],
        {
            cppName:
                target === "view"
                    ? "mat4_multiply_into_view"
                    : target === "f32"
                      ? "mat4_multiply_into"
                      : "mat4_multiply_into_f64",
            returns: "void",
            templateParameters: ["typename MatA", "typename MatB"],
        },
    );
}

/** Scalar parameters whose native names are their pinned ones. */
export function numberParameters(
    names: readonly string[],
): PinnedFunctionParameter[] {
    return names.map((name) => ({ pinned: name, cpp: name, kind: "number" }));
}

/** The TRS operands `composeMat4` and its buffer writer take, in order. */
export const TRS_OPERANDS = numberParameters([
    "tx",
    "ty",
    "tz",
    "qx",
    "qy",
    "qz",
    "qw",
    "sx",
    "sy",
    "sz",
]);

/**
 * The pinned TRS matrix writer, into the storage the caller holds: sixteen
 * lanes of `kind`'s width, or the `container` that has them at `off`.
 */
export function lowerMat4ComposeWriterCpp(
    context: LoweringContext,
    options: {
        cppName: string;
        inline?: boolean;
        kind?: "mat4" | "mat4F64";
        container?: string;
        offset?: "number" | "index";
    },
): string {
    return lowerPinnedFunction(
        context,
        "src/math/compose-mat4-into-buffer.ts",
        "composeMat4IntoBuffer",
        [
            {
                pinned: "dst",
                cpp: "dst",
                kind: options.kind ?? "mat4",
                annotation: MAT4_BUFFER_ANNOTATION,
                ...(options.container
                    ? { cppType: options.container, mutableRecord: true }
                    : {}),
            },
            { pinned: "off", cpp: "off", kind: options.offset ?? "number" },
            ...TRS_OPERANDS,
        ],
        {
            cppName: options.cppName,
            returns: "void",
            inline: options.inline ?? false,
        },
    );
}

/**
 * A function declared INSIDE a pinned function's body, by name.
 *
 * The camera factories keep their per-instance arithmetic as nested
 * declarations over the record they close over (`localEyePosition` inside
 * `createArcRotateCamera`), which `LoweringContext.functionDeclaration`
 * cannot reach because it walks module-level statements only. The
 * enclosing declaration is resolved first, so a nested name that moved
 * out of it -- or gained a twin -- fails by both names.
 */
export function nestedFunctionDeclaration(
    context: LoweringContext,
    modulePath: string,
    enclosing: string,
    symbolName: string,
): { file: ts.SourceFile; declaration: ts.FunctionDeclaration } {
    const outer = context.functionDeclaration(modulePath, enclosing);
    const nested = context.findNodes(
        outer.declaration,
        (node): node is ts.FunctionDeclaration =>
            ts.isFunctionDeclaration(node) &&
            node.name?.text === symbolName &&
            node.body !== undefined,
    );
    if (nested.length !== 1) {
        context.contractError(
            outer.declaration,
            `Expected one nested function '${symbolName}' with a body ` +
                `inside pinned ${enclosing}.`,
        );
    }
    return { file: outer.file, declaration: nested[0]! };
}

/** The pinned full 4x4 inverse, including its f32 allocation boundary. */
export function lowerMat4InvertCpp(
    context: LoweringContext,
    options: { inline?: boolean; cppName?: string } = {},
): string {
    const module = "src/math/invert-mat4.ts";
    const symbol = "invertMat4";
    const at = context.functionDeclaration(module, symbol).declaration;
    return lowerPinnedFunction(
        context,
        module,
        symbol,
        [{ pinned: "input", kind: "mat4Const", cpp: "input" }],
        {
            ...options,
            cppName: options.cppName ?? "mat4_invert",
            localStorage: [
                {
                    pinned: "m",
                    initializer: "input",
                    binding: { cpp: "input", type: "f32" },
                },
                {
                    pinned: "out",
                    initializer: "allocateMat4()",
                    binding: { cpp: "out", type: "f32" },
                    declaration: "std::array<float, 16> out{};",
                },
            ],
            calls: new Map([]),
            returns: {
                type: "std::optional<std::array<float, 16>>",
                value: (_lowerer, expression) => {
                    const returned = expression
                        ? context.unwrapExpression(expression)
                        : undefined;
                    if (returned?.kind === ts.SyntaxKind.NullKeyword)
                        return "std::nullopt";
                    if (
                        returned &&
                        ts.isIdentifier(returned) &&
                        returned.text === "out"
                    )
                        return "out";
                    return context.contractError(
                        returned ?? at,
                        "Expected pinned invertMat4 to return null or out.",
                    );
                },
            },
        },
    );
}

/**
 * `invertMat4ToRefOrIdentity`, over any 16-element matrix the caller holds
 * (`Matrix`), into an f32 result: one lowering for every translation unit
 * that reaches it. `fixedInput` takes sixteen f32 lanes instead.
 */
export function lowerInvertMat4ToRefOrIdentityCpp(
    context: LoweringContext,
    options: {
        calls?: ReadonlyMap<string, (args: readonly string[]) => string>;
        cppName?: string;
        fixedInput?: boolean;
    } = {},
): string {
    return lowerPinnedFunction(
        context,
        "src/math/invert-mat4-to-ref-or-identity.ts",
        "invertMat4ToRefOrIdentity",
        [
            {
                pinned: "input",
                kind: "mat4Const",
                cpp: "input",
                ...(options.fixedInput ? {} : { cppType: "Matrix" }),
            },
            {
                pinned: "result",
                kind: "mat4",
                annotation: "Mat4",
                cpp: "result",
            },
        ],
        {
            cppName: options.cppName ?? "mat4_invert_to_ref_or_identity",
            inline: true,
            ...(options.fixedInput
                ? {}
                : { templateParameters: ["typename Matrix"] }),
            ...(options.calls ? { calls: options.calls } : {}),
            returns: "void",
        },
    );
}

/**
 * The native spellings of the pinned camera and matrix helpers a lowered
 * frame function calls (`camera_math.hpp`, `pinned_matrix.hpp`, and
 * `packMat4IntoF32`'s fast path below), shared by every lowering that reads
 * a camera per frame.
 */
export const PINNED_CAMERA_CALLS: ReadonlyMap<
    string,
    (args: readonly string[]) => string
> = new Map<string, (args: readonly string[]) => string>([
    [
        "getEffectiveAspectRatio",
        (args) => `effective_aspect_ratio(${args.join(", ")})`,
    ],
    ["getProjectionMatrix", (args) => `build_projection(${args.join(", ")})`],
    ["getViewMatrix", (args) => `build_camera_view_matrix(${args.join(", ")})`],
    [
        "getViewProjectionMatrix",
        (args) => `build_view_projection(${args.join(", ")})`,
    ],
    [
        "packMat4IntoF32",
        (args) =>
            `pack_mat4_into_f32(${args[0]}.data(), ${args[1]}, ${args[2]})`,
    ],
]);

/** `Float32Array.prototype.fill`, over a native float array. */
export const PINNED_FLOAT_ARRAY_METHODS: NonNullable<
    PinnedNumericScope["methods"]
> = new Map([
    [
        "fill",
        (receiver: string, args: readonly string[]) =>
            `${receiver}.fill(static_cast<float>(${args[0]}))`,
    ],
]);

/**
 * `packMat4IntoF32`'s fast path: one sixteen-element matrix at source
 * offset zero, which the pin's own `view.set(src, offsetFloats)` copies.
 * The slab walk behind the guard is asserted present and not translated,
 * so a caller reaching it is a pin change this lowering refuses.
 */
export function lowerPackMat4IntoF32FastPathCpp(
    context: LoweringContext,
): string {
    const module = "src/math/pack-mat4-into-f32.ts";
    const { declaration } = context.functionDeclaration(
        module,
        "packMat4IntoF32",
    );
    const guard = context.findNodes(
        declaration,
        (node): node is ts.IfStatement =>
            ts.isIfStatement(node) &&
            sameSource(
                node.expression,
                "srcOffsetFloats === 0 && src.length === 16",
            ),
    );
    if (
        guard.length !== 1 ||
        !context.hasCall(guard[0]!.thenStatement, "set")
    ) {
        context.contractError(
            declaration,
            "Expected packMat4IntoF32 to copy a sixteen-element matrix " +
                "at source offset zero through view.set.",
        );
    }
    return `// ${context.provenance(module, "packMat4IntoF32")}
// The fast path: one matrix, source offset zero, \`view.set(src, offset)\`.
void pack_mat4_into_f32(
    float* view,
    const std::array<float, 16>& mat,
    double offset_floats) {
    std::copy_n(
        mat.data(),
        16,
        view + static_cast<std::size_t>(offset_floats));
}`;
}

/** A pinned function of scalars (and at most a Mat4Storage target), as C++. */
export function lowerPinnedFunction(
    context: LoweringContext,
    modulePath: string,
    symbolName: string,
    parameters: readonly PinnedFunctionParameter[],
    options: {
        cppName: string;
        /**
         * `void` emits no return contract, `double` and `bool` wire the
         * value through unchanged; a `{ type, value }` pair is a caller-owned
         * return — the emitted C++ type, and how a returned expression
         * becomes it (a `new F32([...])` literal, an object literal the
         * caller mirrors as a struct). The lowerer is passed in so the
         * hook can translate the returned expression's own parts.
         */
        returns:
            | "void"
            | "double"
            | "bool"
            | {
                  type: string;
                  value: (
                      lowerer: PinnedNumericLowerer,
                      expression: ts.Expression | undefined,
                  ) => string;
              };
        /** Emit `inline` — for a function landing in a generated header. */
        inline?: boolean;
        /** C++ template parameter declarations; numeric bindings stay explicit. */
        templateParameters?: readonly string[];
        /** Calls the body may make. The caller owns the whole map. */
        calls?: ReadonlyMap<string, (args: readonly string[]) => string>;
        /** Buffer operations retain the numeric lowerer's receiver/alias rules. */
        methods?: PinnedNumericScope["methods"];
        arrayCopy?: PinnedNumericScope["arrayCopy"];
        /** See `PinnedNumericScope.matrixCalls`. */
        matrixCalls?: ReadonlySet<string>;
        nullableMatrixCalls?: ReadonlySet<string>;
        /** See `PinnedNumericScope.recordCalls`. */
        recordCalls?: ReadonlyMap<string, readonly string[]>;
        /** See `PinnedNumericScope.tupleCalls`. */
        tupleCalls?: ReadonlyMap<string, number>;
        /** See `PinnedNumericScope.fixedTupleCalls`. */
        fixedTupleCalls?: ReadonlyMap<string, number>;

        /**
         * Bindings keyed by the SOURCE TEXT the body reads them through,
         * for a member of a record parameter: the translator resolves
         * `light.position` by that text, so binding it is what lets the
         * body index it. The caller owns the spelling because it owns the
         * native record the member lands on.
         */
        memberBindings?: ReadonlyMap<string, PinnedBinding>;
        localStorage?: readonly PinnedLocalStorage[];
        armOf?: PinnedFunctionArm;
        /**
         * Parameters the EMISSION needs that the pin does not name, ahead
         * of its own: state a pinned body reaches through a closure and a
         * free C++ function has to be handed. They take no binding, so the
         * body cannot read them -- only the `calls` the caller bound can.
         */
        leadingParameters?: readonly string[];
        trailingParameters?: readonly string[];
        /** See `PinnedNumericScope.statement`. */
        statement?: PinnedNumericScope["statement"];
        /** See `PinnedNumericScope.expression`. */
        expression?: PinnedNumericScope["expression"];
        /** See `PinnedNumericScope.indexedCall`. */
        indexedCall?: PinnedNumericScope["indexedCall"];
        /** See `PinnedNumericScope.callShapes`. */
        callShapes?: PinnedNumericScope["callShapes"];
        /** See `PinnedNumericScope.recordLiteral`. */
        recordLiteral?: PinnedNumericScope["recordLiteral"];
        /**
         * The module-level pinned function whose body declares
         * `symbolName` as a nested function, for a body the pin keeps
         * inside its factory. The provenance names both.
         */
        enclosing?: string;
    },
): string {
    const parts = lowerPinnedFunctionParts(
        context,
        modulePath,
        symbolName,
        parameters,
        options,
    );
    return (
        `// ${parts.provenance}\n` +
        (options.templateParameters
            ? `template <${options.templateParameters.join(", ")}>\n`
            : "") +
        `${options.inline ? "inline " : ""}${parts.declaration} {\n` +
        `${parts.body}\n}`
    );
}

/**
 * The same lowering as its parts -- the provenance line, the declaration
 * (`<return type> <name>(<parameters>)`) and the body -- for a caller that
 * emits the prototype ahead of the definition, as a translation unit with
 * mutually calling functions has to. `definitionHead` is the declaration
 * without default arguments, which C++ forbids the definition to repeat.
 */
export function lowerPinnedFunctionParts(
    context: LoweringContext,
    modulePath: string,
    symbolName: string,
    parameters: readonly PinnedFunctionParameter[],
    options: Parameters<typeof lowerPinnedFunction>[4],
): {
    provenance: string;
    declaration: string;
    definitionHead: string;
    body: string;
} {
    const { file, declaration } = options.enclosing
        ? nestedFunctionDeclaration(
              context,
              modulePath,
              options.enclosing,
              symbolName,
          )
        : context.functionDeclaration(modulePath, symbolName);
    if (declaration.parameters.length !== parameters.length) {
        context.contractError(
            declaration,
            `Expected pinned ${symbolName} to take ` +
                `${parameters.length} parameter(s).`,
        );
    }
    const bindings = new Map<string, PinnedBinding>();
    const signature: { declared: string; defaulted?: string }[] = (
        options.leadingParameters ?? []
    ).map((declared) => ({ declared }));
    declaration.parameters.forEach((parameter, index) => {
        const spec = parameters[index]!;
        const kind = parameterKinds[spec.kind];
        const annotation = spec.annotation ?? kind.annotation;
        // A defaulted pinned parameter is usually left unannotated, and
        // its type is then its own initializer's -- `epsilon = 1e-10` is
        // a `number` as surely as `epsilon: number` would be. Read that
        // way rather than exempted, so a default that stopped being a
        // number still fails the annotation check by name.
        const defaulted = parameter.initializer
            ? context.unwrapExpression(parameter.initializer)
            : undefined;
        const defaultAnnotation = !defaulted
            ? undefined
            : ts.isNumericLiteral(defaulted) ||
                isInfinity(defaulted) ||
                (ts.isIdentifier(defaulted) && context.constantOf(defaulted))
              ? "number"
              : defaulted.kind === ts.SyntaxKind.TrueKeyword ||
                  defaulted.kind === ts.SyntaxKind.FalseKeyword
                ? "boolean"
                : undefined;
        if (
            !ts.isIdentifier(parameter.name) ||
            parameter.name.text !== spec.pinned ||
            (parameter.type
                ? !sameSource(parameter.type, annotation)
                : defaultAnnotation !== annotation)
        ) {
            context.contractError(
                parameter,
                `Expected pinned ${symbolName} parameter ${index} to be ` +
                    `'${spec.pinned}: ${annotation}'.`,
            );
        }
        if (spec.optional && !parameter.questionToken) {
            context.contractError(
                parameter,
                `Expected pinned '${spec.pinned}' to stay optional.`,
            );
        }
        if (
            spec.defaultValue !== undefined &&
            (!defaulted ||
                context.numericValue(defaulted, file) !== spec.defaultValue)
        ) {
            context.contractError(
                parameter,
                `Expected pinned '${spec.pinned}' to default to ${spec.defaultValue}.`,
            );
        }
        if (spec.absent) {
            if (!parameter.questionToken) {
                context.contractError(
                    parameter,
                    `Expected pinned ${symbolName} parameter ` +
                        `'${spec.pinned}' to stay optional; the reached ` +
                        "slice supplies none.",
                );
            }
            bindings.set(spec.pinned, absentBinding("undefined"));
            return;
        }
        bindings.set(
            spec.pinned,
            spec.binding ?? {
                cpp: spec.cpp,
                type: kind.bindingType,
            },
        );
        if (spec.specialized) {
            if (!spec.binding)
                context.contractError(
                    parameter,
                    "A specialized parameter requires a binding.",
                );
            return;
        }
        const declared = spec.cppType
            ? `${spec.mutableRecord ? "" : "const "}${spec.cppType}& ` +
              `${spec.cpp}`
            : kind.declare(spec.cpp);
        if (
            spec.pinnedDefault &&
            defaultAnnotation !== "number" &&
            defaultAnnotation !== "boolean"
        ) {
            context.contractError(
                parameter,
                `Expected pinned ${symbolName} parameter ` +
                    `'${spec.pinned}' to carry a numeric or boolean default.`,
            );
        }
        const cppDefault =
            spec.pinnedDefault && defaulted
                ? defaultAnnotation === "boolean"
                    ? String(defaulted.kind === ts.SyntaxKind.TrueKeyword)
                    : isInfinity(defaulted)
                      ? doubleCpp(Infinity)
                      : doubleLiteral(context.numericValue(defaulted, file))
                : spec.cppDefault;
        signature.push({
            declared,
            ...(cppDefault === undefined
                ? {}
                : { defaulted: `${declared} = ${cppDefault}` }),
        });
        if (spec.kind === "record" && !spec.cppType) {
            context.contractError(
                parameter,
                `A record parameter needs its C++ type: '${spec.pinned}'.`,
            );
        }
    });
    signature.push(
        ...(options.trailingParameters ?? []).map((declared) => ({ declared })),
    );
    for (const [text, binding] of options.memberBindings ?? []) {
        bindings.set(text, binding);
    }
    const statements = functionStatements(context, declaration, options.armOf);
    const storageDeclarations: string[] = [];
    for (const storage of options.localStorage ?? []) {
        const locals = statements
            .filter(ts.isVariableStatement)
            .flatMap((statement) => [...statement.declarationList.declarations])
            .filter(
                (local) =>
                    ts.isIdentifier(local.name) &&
                    local.name.text === storage.pinned,
            );
        const local = locals[0];
        if (
            locals.length !== 1 ||
            !local?.initializer ||
            bindings.has(storage.pinned)
        ) {
            context.contractError(
                local ?? declaration,
                `Expected one unbound pinned local '${storage.pinned}' with an initializer.`,
            );
        }
        context.assertExpressionShape(
            local.initializer,
            storage.initializer,
            `Pinned ${symbolName} '${storage.pinned}' storage initializer`,
        );
        bindings.set(storage.pinned, storage.binding);
        if (storage.declaration)
            storageDeclarations.push(`    ${storage.declaration}`);
    }
    const lowerer: PinnedNumericLowerer = new PinnedNumericLowerer(file, {
        bindings,
        calls: options.calls ?? new Map(),
        ...(options.methods ? { methods: options.methods } : {}),
        ...(options.arrayCopy ? { arrayCopy: options.arrayCopy } : {}),
        ...(options.matrixCalls ? { matrixCalls: options.matrixCalls } : {}),
        ...(options.nullableMatrixCalls
            ? { nullableMatrixCalls: options.nullableMatrixCalls }
            : {}),
        ...(options.recordCalls ? { recordCalls: options.recordCalls } : {}),
        ...(options.tupleCalls ? { tupleCalls: options.tupleCalls } : {}),
        ...(options.fixedTupleCalls
            ? { fixedTupleCalls: options.fixedTupleCalls }
            : {}),

        ...(options.indexedCall ? { indexedCall: options.indexedCall } : {}),
        ...(options.callShapes ? { callShapes: options.callShapes } : {}),
        ...(options.recordLiteral
            ? { recordLiteral: options.recordLiteral }
            : {}),
        ...(options.statement ? { statement: options.statement } : {}),
        ...(options.expression ? { expression: options.expression } : {}),
        ...(options.returns === "void"
            ? {}
            : {
                  returnValue: (
                      expression: ts.Expression | undefined,
                  ): string => {
                      const returns = options.returns;
                      if (typeof returns !== "string") {
                          return returns.value(lowerer, expression);
                      }
                      if (!expression) {
                          return context.contractError(
                              declaration,
                              `Expected pinned ${symbolName} to return a ` +
                                  "value.",
                          );
                      }
                      return lowerer.expression(expression);
                  },
              }),
    });
    const body = [
        ...storageDeclarations,
        ...lowerer.statements(statements, "    "),
    ].join("\n");
    const returnType =
        typeof options.returns === "string"
            ? options.returns
            : options.returns.type;
    const head = (list: readonly string[]): string =>
        `${returnType} ${options.cppName}(\n    ${list.join(",\n    ")})`;
    return {
        provenance: context.provenance(
            modulePath,
            options.enclosing
                ? `${options.enclosing}.${symbolName}`
                : symbolName,
        ),
        declaration: head(
            signature.map(({ declared, defaulted }) => defaulted ?? declared),
        ),
        definitionHead: head(signature.map(({ declared }) => declared)),
        body,
    };
}
