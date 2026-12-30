/**
 * What the code of a program runs, read off the program: what a block always
 * does (`blockDoes`), the promises it waits for (`waitedFor`), and what may
 * run before or after an expression run order comes to (`ProgramRuns`).
 */
import ts from "typescript";
import type { ReachState } from "./engine-reach-state.js";
import { localInitializer, unview } from "./engine.js";
import type {
    IrBlock,
    IrExpression,
    IrFunction,
    IrLocal,
    IrStatement,
} from "./model.js";
import { nestedBlocks, walker, walkFunction } from "./walk.js";

/** A function, or statements of one. */
export type ProgramCode =
    IrFunction | { readonly statements: readonly IrStatement[] };

/** Visits every expression and statement of `code`, a function's parameters included. */
export function walkCode(
    code: ProgramCode,
    visit: (value: IrExpression) => void,
    visitStatement: (statement: IrStatement) => void = () => undefined,
): void {
    if ("statements" in code)
        walker(visit, visitStatement).block({
            statements: [...code.statements],
        });
    else walkFunction(code, visit, visitStatement);
}

/** The function a local always holds. */
function localFunction(local: IrLocal): IrFunction | undefined {
    const value = local.reassigned ? undefined : localInitializer(local);
    const held = value && unview(value);
    return held?.kind === "closure" ? held.function : undefined;
}

/** Whether `statement` waits, itself: a closure's awaits are its own. */
export function waits(statement: IrStatement): boolean {
    let found = false;
    walkCode({ statements: [statement] }, (value) => {
        if (value.kind === "await") found = true;
    });
    return found;
}

/** Whether a statement of a block may leave it before the next one, by a `throw` too where one is `handled`. */
export function leavesBlock(statement: IrStatement, handled = false): boolean {
    const leaves = (
        each: IrStatement,
        inner: "loop" | "switch" | "",
    ): boolean => {
        switch (each.kind) {
            case "return":
                return true;
            case "throw":
                return handled;
            case "break":
                return inner === "" || each.label !== undefined;
            case "continue":
                return inner !== "loop" || each.label !== undefined;
        }
        const within =
            each.kind === "loop" ||
            each.kind === "for-of" ||
            each.kind === "for-in"
                ? "loop"
                : each.kind === "switch" && inner === ""
                  ? "switch"
                  : inner;
        return nestedBlocks(each).some((block) =>
            block.statements.some((nested) => leaves(nested, within)),
        );
    };
    return leaves(statement, "");
}

/** How a function waits for a promise it makes. */
export interface Waiting {
    /** Whether it returns the promise, its caller's to wait for. */
    readonly returned: boolean;
    /** Whether it goes on where the promise is rejected. */
    readonly handled: boolean;
}

/**
 * How the function holding `value` waits for the promise it gives, where it
 * stands; undefined where it does not. The source tells, as generation drops
 * an await nothing suspends at.
 */
export function waitedFor(value: IrExpression): Waiting | undefined {
    const { node } = value;
    const parent = node.parent as ts.Node | undefined;
    // The call of a function given by its name: what makes it returns it.
    return value.kind === "call" &&
        !ts.isCallExpression(node) &&
        parent &&
        ts.isCallExpression(parent) &&
        parent.expression !== node
        ? { returned: true, handled: false }
        : nodeWaitedFor(node);
}

function nodeWaitedFor(node: ts.Node): Waiting | undefined {
    const parent = node.parent as ts.Node | undefined;
    if (!parent) return undefined;
    if (
        ts.isParenthesizedExpression(parent) ||
        ts.isAsExpression(parent) ||
        ts.isNonNullExpression(parent) ||
        ts.isSatisfiesExpression(parent)
    )
        return nodeWaitedFor(parent);
    if (ts.isAwaitExpression(parent))
        return { returned: false, handled: false };
    if (
        ts.isReturnStatement(parent) ||
        (ts.isArrowFunction(parent) && parent.body === node)
    )
        return { returned: true, handled: false };
    /** How `outer`, a promise that settles after this one, is waited for. */
    const through = (outer: ts.Node, handled: boolean): Waiting | undefined => {
        const waiting = nodeWaitedFor(outer);
        return waiting && { ...waiting, handled: waiting.handled || handled };
    };
    if (ts.isPropertyAccessExpression(parent)) {
        const call = parent.parent;
        if (!ts.isCallExpression(call) || call.expression !== parent)
            return undefined;
        switch (parent.name.text) {
            case "catch":
                return through(call, true);
            case "then":
                return through(call, call.arguments.length > 1);
            case "finally":
                return through(call, false);
            default:
                return undefined;
        }
    }
    // The list of promises it takes, or one of them.
    if (ts.isArrayLiteralExpression(parent))
        return ts.isCallExpression(parent.parent)
            ? nodeWaitedFor(parent)
            : undefined;
    const all = ts.isCallExpression(parent) ? parent.expression.getText() : "";
    return all === "Promise.all" || all === "Promise.allSettled"
        ? through(parent, all === "Promise.allSettled")
        : undefined;
}

/** What `blockDoes` looks for. */
export interface Sought {
    /** Whether evaluating `value` itself does it, the function waiting for it as `waiting` tells; undefined to look into it. */
    readonly does: (
        value: IrExpression,
        waiting: Waiting | undefined,
    ) => boolean | undefined;
    /** Whether the function `call` calls always does it. */
    readonly called: (
        call: IrExpression,
        waiting: Waiting | undefined,
    ) => boolean;
    /** Whether `statement`, which does not do it, may keep what follows it from doing it, a `throw` being `handled`. */
    readonly stops: (statement: IrStatement, handled: boolean) => boolean;
    /** Whether a `try` that handles its failure does what its block does. */
    readonly handles: boolean;
}

/** Whether running `block` always does what is `sought`, its failure being `handled`. */
export function blockDoes(
    block: IrBlock,
    sought: Sought,
    handled = false,
): boolean {
    for (const statement of block.statements) {
        if (statementDoes(statement, sought, handled)) return true;
        if (sought.stops(statement, handled)) return false;
    }
    return false;
}

/** Whether running `statement` always does what is `sought`. */
export function statementDoes(
    statement: IrStatement,
    sought: Sought,
    handled = false,
): boolean {
    const value = (each: IrExpression | undefined): boolean =>
        each !== undefined && valueDoes(each, sought);
    const block = (each: IrBlock | undefined): boolean =>
        each !== undefined && blockDoes(each, sought, handled);
    switch (statement.kind) {
        case "expression":
        case "throw":
        case "return":
            return value(statement.value);
        case "declare":
            return value(statement.initializer);
        case "block":
        case "labeled":
            return block(statement.body);
        case "if":
            return (
                value(statement.test) ||
                (block(statement.then) && block(statement.otherwise))
            );
        case "try":
            return (
                block(statement.finalizer) ||
                (statement.handler
                    ? sought.handles && blockDoes(statement.body, sought, true)
                    : block(statement.body))
            );
        case "for-of":
            return value(statement.iterable);
        case "for-in":
            return value(statement.object);
        case "switch":
            return value(statement.discriminant);
        default:
            return false;
    }
}

/** Whether evaluating `value` always does what is `sought`. */
function valueDoes(
    value: IrExpression,
    sought: Sought,
    waiting = waitedFor(value),
): boolean {
    const each = (inner: IrExpression): boolean => valueDoes(inner, sought);
    const here = sought.does(value, waiting);
    if (here !== undefined) return here;
    switch (value.kind) {
        case "await":
        case "view":
            return each(value.value);
        case "local": {
            const call = waiting && promisedCall(value.local);
            return call !== undefined && valueDoes(call, sought, waiting);
        }
        case "assign":
            return value.operator === undefined && each(value.value);
        case "sequence":
            return value.expressions.some(each);
        case "array":
            return value.elements.some((element) => each(element.value));
        case "logical":
            return each(value.left);
        case "conditional":
            return (
                each(value.test) || (each(value.then) && each(value.otherwise))
            );
        case "call":
            if (value.optional) return false;
            return (
                value.arguments.some((argument) => each(argument.value)) ||
                (value.callee.kind === "intrinsic" &&
                    value.callee.receiver !== undefined &&
                    each(value.callee.receiver)) ||
                sought.called(value, waiting)
            );
        default:
            return false;
    }
}

/** The call whose promise `local` always holds. */
export function promisedCall(local: IrLocal): IrExpression | undefined {
    const value = local.reassigned ? undefined : localInitializer(local);
    const held = value && unview(value);
    return held?.kind === "call" ? held : undefined;
}

/** Reports each use `code` makes of a program function: a call, or a value that is not a local's own, which its reads are. */
function functionUses(
    code: ProgramCode,
    report: (fn: IrFunction) => void,
): void {
    const declared = new Set<IrExpression>();
    walkCode(
        code,
        (value) => {
            const fn =
                value.kind === "closure" && !declared.has(value)
                    ? value.function
                    : value.kind === "local"
                      ? localFunction(value.local)
                      : value.kind === "call" &&
                          value.callee.kind === "function"
                        ? value.callee.function
                        : value.kind === "new"
                          ? value.class.construct
                          : undefined;
            if (fn) report(fn);
        },
        (statement) => {
            if (
                statement.kind === "declare" &&
                statement.initializer &&
                localFunction(statement.local)
            )
                declared.add(unview(statement.initializer));
        },
    );
}

/** The blocks holding an expression, the innermost first, each with the index of its statement. */
export type ExpressionPath = readonly {
    readonly block: IrBlock;
    readonly index: number;
}[];

const isLoop = (statement: IrStatement): boolean =>
    statement.kind === "loop" ||
    statement.kind === "for-of" ||
    statement.kind === "for-in";

/**
 * What `around` may do before its block `inner` runs, beside it: `count`
 * tells how many times statements do it.
 */
export function ranBefore(
    around: IrStatement,
    inner: IrBlock,
    count: (statements: readonly IrStatement[]) => number,
): number {
    const outside = (blocks: readonly IrBlock[]): number =>
        blocks.reduce(
            (left, { statements }) => left - count(statements),
            count([around]),
        );
    // An earlier turn runs all of it.
    if (isLoop(around)) return count([around]);
    switch (around.kind) {
        case "if":
            return outside(nestedBlocks(around));
        case "switch":
            return outside([inner]);
        case "try":
            return inner === around.body ? 0 : outside([inner]);
        default:
            return 0;
    }
}

export class ProgramRuns {
    /** The functions that hold or call each program function. */
    private readonly users = new Map<IrFunction, Set<IrFunction>>();
    /** The function each expression is in. */
    private owners: ReadonlyMap<IrExpression, IrFunction> | undefined;

    public constructor(private readonly state: ReachState) {
        for (const fn of state.program.functions)
            functionUses(fn, (used) => {
                const users = this.users.get(used);
                if (users) users.add(fn);
                else this.users.set(used, new Set([fn]));
            });
    }

    /** The calls of `fn`, where the program only calls it; undefined for one it also holds as a value or never calls. */
    public sitesOf(fn: IrFunction): readonly IrExpression[] | undefined {
        const sites = this.state.callSites.get(fn);
        return sites?.length &&
            (!this.state.referenced.has(fn) ||
                this.state.calledDirectly.has(fn))
            ? sites
            : undefined;
    }

    /** The blocks of `block` holding `sought`. */
    public path(
        block: IrBlock,
        sought: IrExpression,
    ): ExpressionPath | undefined {
        const index = block.statements.findIndex((statement) =>
            holds([statement], sought),
        );
        if (index < 0) return undefined;
        for (const nested of nestedBlocks(block.statements[index]!)) {
            const inner = this.path(nested, sought);
            if (inner) return [...inner, { block, index }];
        }
        return [{ block, index }];
    }

    /**
     * `functions` and those holding or calling one, but the ones `known`
     * tells apart; undefined where the program runs one this module does not
     * see it call.
     */
    public running(
        functions: Iterable<IrFunction>,
        known: (fn: IrFunction) => boolean,
    ): ReadonlySet<IrFunction> | undefined {
        const running = new Set(functions);
        // A function the loop adds is visited too: a `Set` iterates it.
        for (const each of running) {
            const users = this.users.get(each);
            if (!users || each.owner) return undefined;
            for (const user of users) if (!known(user)) running.add(user);
        }
        return running;
    }

    /** How many times `statements` hold or call one of `functions`. */
    public mentions(
        statements: readonly IrStatement[],
        functions: ReadonlySet<IrFunction>,
    ): number {
        if (functions.size === 0) return 0;
        let mentions = 0;
        functionUses({ statements }, (fn) => {
            if (functions.has(fn)) mentions++;
        });
        return mentions;
    }

    /** Whether `change` may run before the program comes to `site`, or while it does. */
    public mayRunBefore(change: IrExpression, site: IrExpression): boolean {
        const way = this.way(site);
        const fn = this.functionOf(change);
        if (!way || !fn) return true;
        const beside = way.get(fn);
        if (beside)
            return this.before(beside, (statements) =>
                holds(statements, change) ? 1 : 0,
            );
        const running = this.running([fn], (user) => way.has(user));
        return (
            !running ||
            [...way.values()].some((path) =>
                this.before(path, (statements) =>
                    this.mentions(statements, running),
                ),
            )
        );
    }

    /** Whether `change` may run once the program went past `site`. */
    public mayRunAfter(change: IrExpression, site: IrExpression): boolean {
        const way = this.way(site);
        return !way || this.runsAfter(change, way, false, new Set());
    }

    /** Whether `change` may run after what `way` leads to, `pending` where its function's promise may settle then. */
    private runsAfter(
        change: IrExpression,
        way: ReadonlyMap<IrFunction, ExpressionPath>,
        pending: boolean,
        seen: ReadonlySet<IrFunction>,
    ): boolean {
        const fn = this.functionOf(change);
        if (!fn || seen.has(fn)) return true;
        const beside = way.get(fn);
        if (beside) {
            const at = beside.findIndex(({ block, index }) =>
                holds(block.statements.slice(0, index), change),
            );
            return (
                at < 0 ||
                beside
                    .slice(at + 1)
                    .some(({ block, index }) =>
                        isLoop(block.statements[index]!),
                    )
            );
        }
        const suspends = pending || isAsync(fn);
        return (
            this.sitesOf(fn)?.every((call) => {
                const waiting = waitedFor(call);
                return (
                    (!suspends || waiting !== undefined) &&
                    !this.runsAfter(
                        call,
                        way,
                        suspends && waiting?.returned === true,
                        new Set([...seen, fn]),
                    )
                );
            }) !== true
        );
    }

    /** The functions the program is in at `site`, each run once, with where; undefined where it does not tell. */
    private way(
        site: IrExpression,
    ): ReadonlyMap<IrFunction, ExpressionPath> | undefined {
        const { entry, startup } = this.state.program;
        const way = new Map<IrFunction, ExpressionPath>();
        for (let at = site; ;) {
            const fn = this.functionOf(at);
            const path = fn && this.path(fn.body, at);
            if (!path || way.has(fn)) return undefined;
            way.set(fn, path);
            if (fn === entry || startup.includes(fn)) return way;
            const [call, ...others] = this.sitesOf(fn) ?? [];
            if (!call || others.length > 0) return undefined;
            at = call;
        }
    }

    /** Whether the program may do what `count` counts before, or in, the statement `path` leads to. */
    private before(
        path: ExpressionPath,
        count: (statements: readonly IrStatement[]) => number,
    ): boolean {
        return path.some(({ block, index }, level) => {
            const at = block.statements[index]!;
            const inner = path[level - 1]?.block;
            return (
                count(block.statements.slice(0, index)) > 0 ||
                (inner ? ranBefore(at, inner, count) : count([at])) > 0
            );
        });
    }

    private functionOf(value: IrExpression): IrFunction | undefined {
        if (!this.owners) {
            const owners = new Map<IrExpression, IrFunction>();
            for (const fn of this.state.program.functions)
                walkFunction(fn, (each) => {
                    owners.set(each, fn);
                });
            this.owners = owners;
        }
        return this.owners.get(value);
    }
}

/** Whether `statements` evaluate `sought` themselves. */
function holds(
    statements: readonly IrStatement[],
    sought: IrExpression,
): boolean {
    let found = false;
    walkCode({ statements }, (value) => {
        if (value === sought) found = true;
    });
    return found;
}

/** Whether calling `fn` gives a promise in the source, whichever awaits generation settled. */
function isAsync(fn: IrFunction): boolean {
    const { declaration } = fn;
    return (
        fn.async ||
        (ts.canHaveModifiers(declaration) &&
            (ts.getModifiers(declaration) ?? []).some(
                ({ kind }) => kind === ts.SyntaxKind.AsyncKeyword,
            ))
    );
}
