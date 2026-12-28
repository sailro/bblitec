import ts from "typescript";
import type { LoweringContext } from "./context.js";
import { PINNED_CONTRACT_DIGESTS } from "./pinned-contract-digests.js";

/** Inventory the factory and every input callback whose native representation is restated. */
export function assertRotationPointerContract(
    context: LoweringContext,
    factory: ts.FunctionDeclaration,
): ts.ArrowFunction & { body: ts.Block } {
    const digests = PINNED_CONTRACT_DIGESTS.rotationFactory;
    const statements = [...factory.body!.statements];
    const key = (statement: ts.Statement): string => {
        if (ts.isVariableStatement(statement))
            return `var ${statement.declarationList.declarations.map((item) => (ts.isIdentifier(item.name) ? item.name.text : "binding")).join(",")}`;
        if (ts.isIfStatement(statement)) return "if";
        if (ts.isReturnStatement(statement)) return "return";
        if (ts.isExpressionStatement(statement)) {
            const expression = statement.expression;
            if (ts.isCallExpression(expression))
                return `call ${context.propertyPath(expression.expression)?.join(".")}`;
            if (ts.isBinaryExpression(expression)) {
                const left = expression.left;
                return `write ${ts.isElementAccessExpression(left) ? `${context.propertyPath(left.expression)?.join(".")}[]` : context.propertyPath(left)?.join(".")}`;
            }
        }
        return "unsupported";
    };
    context.assertStatementInventory(
        factory,
        statements,
        "createPlaneRotationGizmo",
        "factory state, geometry and registration retain order",
        [
            "var color",
            "var tessellation",
            "var thickness",
            "var utilityScene",
            "var materials",
            "var root",
            "write root.material",
            "write root.visible",
            "call addToScene",
            "var q",
            "call root.rotationQuaternion.set",
            "call root.scaling.set",
            "var ring",
            "write ring.material",
            "call ring.rotation.set",
            "write ring.parent",
            "call addToScene",
            "var collider",
            "write collider.material",
            "call collider.rotation.set",
            "write collider.visible",
            "write collider.parent",
            "call addToScene",
            "var rotationColor",
            "var rotationDisplayMaterial",
            "var rotationDisplayPlane",
            "write rotationDisplayPlane.material",
            "call rotationDisplayPlane.rotation.set",
            "write rotationDisplayPlane.visible",
            "write rotationDisplayPlane.pickable",
            "write rotationDisplayPlane.parent",
            "call addToScene",
            "var drag",
            "write drag._colliders",
            "var onRotationChanged",
            "var planeNormal",
            "var initialNormal",
            "write planeNormal.x",
            "write planeNormal.y",
            "write planeNormal.z",
            "var localNormal",
            "var lastDragPoint",
            "var cumulativeAngle",
            "var anglesUniform",
            "var gizmo",
            "call drag.onDragStart.add",
            "call drag.onDragEnd.add",
            "call drag.onHoverStart.add",
            "call drag.onHoverEnd.add",
            "call drag.onDrag.add",
            "var canvas",
            "if",
            "write gizmo._disposeFollow",
            "return",
        ],
        key,
    );
    const index = (name: string): number =>
        statements.findIndex((statement) => key(statement) === `var ${name}`);
    const slice = (from: string, to: string): ts.Statement[] =>
        statements.slice(index(from), index(to));
    context.assertPinnedDigest(
        factory,
        slice("drag", "canvas").slice(0, 13),
        digests.initialState,
        "rotation pointer initial state and collider/anchor ownership",
    );
    context.assertPinnedDigest(
        factory,
        statements.slice(index("canvas"), index("canvas") + 2),
        digests.canvasRegistration,
        "rotation host canvas registration",
    );
    const registrations = context.findNodes(
        factory,
        (node): node is ts.CallExpression =>
            ts.isCallExpression(node) &&
            context
                .propertyPath(node.expression)
                ?.join(".")
                .startsWith("drag.on") === true,
    );
    const callback = (name: string): ts.ArrowFunction => {
        const found = registrations.filter(
            (node) =>
                context.propertyPath(node.expression)?.join(".") ===
                `drag.${name}.add`,
        );
        const candidate = found[0]?.arguments[0];
        if (
            found.length !== 1 ||
            found[0]!.arguments.length !== 1 ||
            !candidate ||
            !ts.isArrowFunction(candidate)
        ) {
            context.contractError(
                factory,
                `Expected exactly one rotation ${name} callback.`,
            );
        }
        return candidate;
    };
    for (const name of [
        "onDragStart",
        "onDragEnd",
        "onHoverStart",
        "onHoverEnd",
    ] as const) {
        const arrow = callback(name);
        context.assertPinnedDigest(
            arrow,
            [arrow],
            digests[name],
            `rotation ${name} state and explicit visual adaptation`,
        );
    }
    const drag = callback("onDrag");
    if (
        !ts.isBlock(drag.body) ||
        drag.parameters.length !== 1 ||
        !ts.isIdentifier(drag.parameters[0]!.name) ||
        drag.parameters[0]!.name.text !== "event"
    ) {
        context.contractError(
            drag,
            "Expected the rotation drag event parameter and block.",
        );
    }
    context.assertStatementInventory(
        drag,
        drag.body.statements,
        "rotation onDrag",
        "all arithmetic translates and other statements are explicit native seams",
        [
            "var node",
            "if",
            "var wm",
            "var nx,ny,nz",
            "var a",
            "var b",
            "var angle",
            "if",
            "var dq",
            "var localDq",
            "var rq",
            "var out",
            "call rq.set",
            "call onRotationChanged.notify",
            "write lastDragPoint",
            "write cumulativeAngle",
            "write anglesUniform[]",
            "call setShaderUniform",
        ],
        key,
    );
    context.assertPinnedDigest(
        drag,
        drag.body.statements.slice(0, 3),
        digests.dragGuard,
        "rotation drag node/active-point guard and world center",
    );
    context.assertPinnedDigest(
        drag,
        drag.body.statements.slice(10, 11),
        digests.dragTarget,
        "rotation quaternion target",
    );
    context.assertPinnedDigest(
        drag,
        drag.body.statements.slice(13),
        digests.dragTail,
        "rotation drag point retention and unsupported observable/sector tail",
    );
    const createDrag = context.functionDeclaration(
        "src/gizmo/pointer-drag.ts",
        "createPointerDrag",
    ).declaration;
    context.assertPinnedDigest(
        createDrag,
        createDrag.body!.statements,
        digests.dragDefaults,
        "pointer drag defaults",
    );
    context.assertPinnedFunctionDigests(
        PINNED_CONTRACT_DIGESTS.rotationLifecycle,
        "rotation lifecycle",
    );
    context.assertPinnedDigest(
        factory,
        statements.slice(-2),
        digests.follow,
        "rotation local-coordinate plane updates and follow lifetime",
    );
    return drag as ts.ArrowFunction & { body: ts.Block };
}
