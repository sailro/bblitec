import type { LoweringServices } from "./lowering-services.js";
/** Public node inputs retain their source slot; graphs alone are deduplicated. */
import ts from "typescript";
import { isPinnedType, pinnedHandleKind, type DataType } from "./data-types.js";
import { isAssignmentExpression, isUpdateExpression } from "./syntax.js";
import type { Value } from "./types.js";
import { libraryStaticMember } from "./symbols.js";

/** The feature a node material's public inputs reach. */
export const NODE_INPUTS_FEATURE = "material:node-inputs";

/** `material.inputs`: its public inputs by name, a fresh map of their handles. */
export function nodeMaterialInputsCpp(
    engine: string,
    material: string,
): string {
    return `bbl::node_material_inputs(${engine}, ${material})`;
}

/** `input.texture = texture` on a texture2d node input; it yields the texture. */
export function setNodeInputTextureCpp(input: string, texture: string): string {
    return `bbl::set_node_input_texture(${input}, ${texture})`;
}

/** `input.value = number` on a scalar node input; it yields the number. */
export function setNodeInputScalarCpp(input: string, value: string): string {
    return `bbl::set_node_input_scalar(${input}, ${value})`;
}

/** Why a node input store refuses: a computed one, or one after scene registration. */
export const NODE_INPUT_REFUSALS = {
    computed:
        "Node inputs support direct texture or scalar value assignment only; computed mutation is not represented.",
    order: "Node input texture changes require setup before scene registration; captured bind-group replacement is not represented.",
} as const;

const textureType: DataType = {
    kind: "optional",
    inner: { kind: "handle", handle: "texture" },
};

export interface NodeInputContext extends Pick<
    LoweringServices,
    | "checker"
    | "unwrap"
    | "compileValue"
    | "bindings"
    | "allocateTemporaryCppName"
    | "emit"
    | "dataLowerer"
    | "fail"
    | "reachFeature"
    | "reachJsData"
    | "admissions"
    | "libraryGlobal"
> {}

export function readNodeInputProperty(
    context: NodeInputContext,
    owner: Value,
    name: string,
    site: ts.Node,
): Value | undefined {
    if (owner.kind === "material" && name === "inputs") {
        context.reachFeature(NODE_INPUTS_FEATURE, site);
        context.reachJsData();
        return {
            kind: "data",
            cpp: nodeMaterialInputsCpp(owner.engineCpp ?? "", owner.cpp),
            dataType: {
                kind: "map",
                key: { kind: "string" },
                value: { kind: "handle", handle: "node-input" },
            },
            freshData: true,
        };
    }
    if (owner.kind !== "node-input") return undefined;
    context.reachFeature(NODE_INPUTS_FEATURE, site);
    context.reachJsData();
    if (name === "texture")
        return {
            kind: "data",
            cpp: `bbl::node_input_texture(${owner.cpp})`,
            dataType: textureType,
            freshData: true,
        };
    if (name === "type")
        return {
            kind: "string",
            cpp: `bbl::node_input_type(${owner.cpp})`,
            dataType: { kind: "string" },
            freshData: true,
        };
    context.fail(
        site,
        `Node input '${name}' reads require numeric value projection that is not represented; type and texture reads are supported.`,
    );
}

function isInput(
    context: NodeInputContext,
    expression: ts.Expression,
): boolean {
    const node = context.unwrap(expression);
    if (
        ts.isIdentifier(node) &&
        context.bindings.lookupOptional(node)?.kind === "node-input"
    )
        return true;
    return (
        pinnedHandleKind(
            context.checker.getNonNullableType(
                context.checker.getTypeAtLocation(node),
            ),
        ) === "node-input"
    );
}

function isInputMap(
    context: NodeInputContext,
    expression: ts.Expression,
): boolean {
    const type = context.checker
        .getTypeAtLocation(context.unwrap(expression))
        .getStringIndexType();
    return (
        type !== undefined &&
        pinnedHandleKind(context.checker.getNonNullableType(type)) ===
            "node-input"
    );
}

export function compileNodeInputMutation(
    context: NodeInputContext,
    expression: ts.Expression,
): Value | undefined {
    const node = context.unwrap(expression);
    const reflective = ts.isCallExpression(node)
        ? libraryStaticMember(context.checker, node.expression)
        : undefined;
    if (
        ts.isCallExpression(node) &&
        reflective?.owner === "Object" &&
        [
            "assign",
            "defineProperty",
            "defineProperties",
            "setPrototypeOf",
        ].includes(reflective.name) &&
        node.arguments[0]
    ) {
        const target = node.arguments[0];
        const type = context.checker.getTypeAtLocation(target);
        if (isPinnedType(type, ["Texture2D"])) {
            context.admissions.noteNodeInputAdmissionFailure(
                node,
                "Node input bindings do not represent reflective texture producer mutation.",
            );
        }
        if (
            isInput(context, target) ||
            isInputMap(context, target) ||
            isPinnedType(type, ["NodeMaterial"])
        ) {
            context.fail(
                node,
                "Reflective node input mutation is not represented.",
            );
        }
    }
    const assignment = isAssignmentExpression(node) ? node : undefined;
    const increment = isUpdateExpression(node) ? node : undefined;
    const target =
        assignment?.left ??
        increment?.operand ??
        (ts.isDeleteExpression(node) ? node.expression : undefined);
    if (!target) return undefined;
    const left = context.unwrap(target);
    if (
        !ts.isPropertyAccessExpression(left) &&
        !ts.isElementAccessExpression(left)
    )
        return undefined;
    if (isInputMap(context, left.expression))
        context.fail(
            left,
            "Node input map replacement is not represented; retain and assign the texture2d handle instead.",
        );
    if (!isInput(context, left.expression)) return undefined;
    if (
        !assignment ||
        assignment.operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
        !ts.isPropertyAccessExpression(left) ||
        !["texture", "value"].includes(left.name.text)
    ) {
        context.fail(left, NODE_INPUT_REFUSALS.computed);
    }
    if (left.name.text === "texture")
        context.admissions.assertNodeInputMutable(node);
    context.reachFeature(NODE_INPUTS_FEATURE, node);
    context.reachJsData();
    const owner = context.allocateTemporaryCppName("node_input");
    context.emit({
        kind: "declaration",
        type: "const bbl::NodeInputHandle",
        name: owner,
        initializer: context.dataLowerer.compileForSink(left.expression, {
            kind: "handle",
            handle: "node-input",
        }),
    });
    if (left.name.text === "value") {
        context.admissions.noteNodeGeometryMutation(
            node,
            "Numeric node input writes do not yet represent the separate uniform layout of geometry views.",
        );
        const value = context.dataLowerer.compileForSink(assignment.right, {
            kind: "number",
        });
        return {
            kind: "number",
            cpp: setNodeInputScalarCpp(owner, value),
            freshData: true,
        };
    }
    const texture = context.dataLowerer.compileForSink(
        assignment.right,
        textureType,
    );
    return {
        kind: "data",
        cpp: setNodeInputTextureCpp(owner, texture),
        dataType: textureType,
        freshData: true,
    };
}
