import ts from "typescript";
import { forEachAnalysisNode } from "../compiler/analysis-walk.js";
import { ClassHierarchy } from "../compiler/class-members.js";
import { convertedOperands } from "../compiler/conversions.js";
import { engineBodies } from "../compiler/engine-bodies.js";
import { EvaluationOrder } from "../compiler/evaluation-order.js";
import {
    encloses,
    isMemberAccess,
    isSuspensionPoint,
    unwrapExpression,
    writeSiteOf,
    type WriteSite,
} from "../compiler/syntax.js";
import { memo } from "./memo.js";

/** The place in the source at which what `node` does is done; a loop's own work is done before its body, a template's value is made a text before the next. */
const doneAt = (node: ts.Node): number =>
    ts.isForOfStatement(node) || ts.isTemplateSpan(node)
        ? node.expression.end
        : node.end;

/** Whether a write leaves a variable with what its right side gives, or with what a test of the variable found. */
const setsWhole = ({ kind, node }: WriteSite): boolean =>
    kind === "assign" ||
    (kind === "logical" &&
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind !==
            ts.SyntaxKind.AmpersandAmpersandEqualsToken);

/** Whether the operand `child` of `parent` runs only sometimes, or another in its place. */
const isOneArm = (parent: ts.Node, child: ts.Node): boolean =>
    (ts.isOptionalChain(parent) && child !== parent.expression) ||
    (ts.isConditionalExpression(parent) && child !== parent.condition) ||
    (ts.isBinaryExpression(parent) &&
        child === parent.right &&
        (parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
            parent.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
            parent.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken));

/** Whether what follows the part `child` of the statement `parent` runs after it: no branch, body or clause. */
const runsFirst = (parent: ts.Node, child: ts.Node): boolean => {
    if (ts.isIfStatement(parent) || ts.isWhileStatement(parent))
        return child === parent.expression;
    if (ts.isForStatement(parent))
        return child === parent.initializer || child === parent.condition;
    if (ts.isForInStatement(parent) || ts.isForOfStatement(parent))
        return child === parent.expression;
    if (ts.isSwitchStatement(parent)) return child === parent.expression;
    return !(
        ts.isDoStatement(parent) ||
        ts.isLabeledStatement(parent) ||
        ts.isTryStatement(parent) ||
        ts.isCaseBlock(parent)
    );
};

/** Whether evaluating the node itself may run code of the program. */
const runsCode = (node: ts.Node): boolean =>
    ts.isCallLikeExpression(node) ||
    isMemberAccess(node) ||
    ts.isSpreadElement(node) ||
    ts.isForOfStatement(node) ||
    convertedOperands(node).length > 0 ||
    // A setter.
    (ts.isBinaryExpression(node) &&
        isMemberAccess(unwrapExpression(node.left)) &&
        writeSiteOf(unwrapExpression(node.left)) !== undefined);

/**
 * Whether another run of a function may come between two of its statements: it
 * waits there, or calls code that may call it again.
 */
export class Reentry {
    private order: EvaluationOrder | undefined;
    private readonly pauses = new Map<ts.Node, readonly ts.Node[]>();

    constructor(
        private readonly program: ts.Program,
        private readonly checker: ts.TypeChecker,
    ) {}

    /**
     * Whether a run of `fn` that writes `variable` may come between what
     * narrowed the variable and `read`, in `fn`. `narrowings` are the
     * references of the variable that find or leave it without what `read`'s
     * type leaves out.
     */
    before(
        read: ts.Expression,
        fn: ts.Node,
        variable: ts.Symbol,
        narrowings: readonly ts.Expression[],
    ): boolean {
        const pauses = this.pausesOf(fn);
        if (pauses.length === 0) return false;
        const at = read.getStart();
        let narrowed: { readonly node: ts.Node; readonly at: number } = {
            node: fn,
            at: -1,
        };
        for (const reference of narrowings) {
            const site = writeSiteOf(reference);
            if (site && !setsWhole(site)) continue;
            const node = site?.node ?? reference;
            const done = doneAt(node);
            if (
                done > narrowed.at &&
                done <= at &&
                this.alwaysBefore(node, read, site !== undefined)
            )
                narrowed = { node, at: done };
        }
        const loops = this.loopsWithout(narrowed.node, read, fn);
        return pauses.some(
            (pause) =>
                ((doneAt(pause) > narrowed.at && doneAt(pause) <= at) ||
                    loops.some((loop) => encloses(loop, pause))) &&
                this.opens(pause, variable),
        );
    }

    /** What in a run of `fn` itself, no function in it, waits or may run code of the program. */
    private pausesOf(fn: ts.Node): readonly ts.Node[] {
        return memo(this.pauses, fn, () => {
            const pauses: ts.Node[] = [];
            ts.forEachChild(fn, (part) =>
                forEachAnalysisNode(
                    part,
                    (node) => {
                        if (
                            isSuspensionPoint(node, { yield: true }) ||
                            runsCode(node)
                        )
                            pauses.push(node);
                    },
                    { functions: "skip", types: "skip" },
                ),
            );
            return pauses;
        });
    }

    /** Whether another run may write `variable` at `pause` (`pausesOf`). */
    private opens(pause: ts.Node, variable: ts.Symbol): boolean {
        if (isSuspensionPoint(pause, { yield: true })) return true;
        this.order ??= EvaluationOrder.ofProgram(
            this.checker,
            new ClassHierarchy(this.checker, this.program),
            engineBodies,
        );
        const { writes } = this.order.footprint([
            {
                node: pause,
                without: ts.isForOfStatement(pause)
                    ? pause.statement
                    : undefined,
            },
        ]);
        return writes.any || writes.variables.has(variable);
    }

    /**
     * Whether `node` ran whenever `read` runs. A reference that is one arm of
     * a test counts, as no other way through the test narrows; a write there
     * does not.
     */
    private alwaysBefore(
        node: ts.Node,
        read: ts.Node,
        writes: boolean,
    ): boolean {
        for (let child = node; ; child = child.parent) {
            const { parent } = child;
            const shared = encloses(parent, read);
            if (
                !runsFirst(parent, child) ||
                (ts.isCaseOrDefaultClause(parent) && !shared) ||
                (isOneArm(parent, child) && (writes || shared))
            )
                return false;
            if (shared) return true;
        }
    }

    /** The loops around `read` in `fn` that run again without `node` running again. */
    private loopsWithout(
        node: ts.Node,
        read: ts.Node,
        fn: ts.Node,
    ): readonly ts.Node[] {
        const loops: ts.Node[] = [];
        for (let at = read; at !== fn; at = at.parent) {
            const { parent } = at;
            if (!ts.isIterationStatement(parent, false)) continue;
            const once =
                ts.isForStatement(parent) ||
                ts.isForInStatement(parent) ||
                ts.isForOfStatement(parent)
                    ? parent.initializer
                    : undefined;
            const taken =
                ts.isForInStatement(parent) || ts.isForOfStatement(parent)
                    ? parent.expression
                    : undefined;
            if (at === taken || (at === once && ts.isForStatement(parent)))
                continue;
            if (
                !encloses(parent, node) ||
                node === fn ||
                (once && encloses(once, node)) ||
                (taken && encloses(taken, node))
            )
                loops.push(parent);
        }
        return loops;
    }
}
