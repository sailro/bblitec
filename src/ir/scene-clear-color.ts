import { engineHandleKind } from "./storage-types.js";
import { objectFields } from "./engine.js";
import {
    engineCallName,
    unview,
    type IrBlock,
    type IrExpression,
    type IrLocal,
    type IrPlace,
    type IrProgram,
    type IrStatement,
} from "./model.js";
import { walkFunction } from "./walk.js";

const LANES: ReadonlySet<string> = new Set(["r", "g", "b", "a"]);

const observed = new WeakMap<object, boolean>();

/**
 * Whether a program can tell the object it stores in `scene.clearColor`
 * from a copy of its colour: it reads the property, or changes a stored
 * object elsewhere than right before its one store. The scene then keeps
 * the object itself; else it takes the colour at each store.
 */
export function clearColorObserved(
    program: Pick<IrProgram, "functions">,
): boolean {
    let known = observed.get(program);
    if (known === undefined) {
        known = readsClearColor(program) || changesStoredColor(program);
        observed.set(program, known);
    }
    return known;
}

function clearColorOf(expression: IrExpression | IrPlace): boolean {
    return (
        expression.kind === "property" &&
        expression.name === "clearColor" &&
        engineHandleKind(expression.object.type) === "scene"
    );
}

/** A read of the property, but for a render task's `clrColor`, which takes the colour it holds then. */
function readsClearColor(program: Pick<IrProgram, "functions">): boolean {
    const taken = new Set<IrExpression>();
    const reads: IrExpression[] = [];
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (clearColorOf(expression)) reads.push(expression);
            if (
                expression.kind !== "call" ||
                engineCallName(expression) !== "createRenderTask"
            )
                return;
            const config = expression.arguments[0]?.value;
            const color = config && objectFields(config)?.get("clrColor");
            if (color) taken.add(unview(color));
        });
    return reads.some((read) => !taken.has(read));
}

/** The colour an expression statement stores in a scene. */
function storedColor(statement: IrStatement): IrExpression | undefined {
    const store =
        statement.kind === "expression" ? unview(statement.value) : undefined;
    return store?.kind === "assign" && clearColorOf(store.target)
        ? unview(store.value)
        : undefined;
}

/** The local whose lane an expression changes (`color.r = x`), if it is one. */
function changedLocal(expression: IrExpression): IrLocal | undefined {
    if (
        (expression.kind !== "assign" && expression.kind !== "update") ||
        expression.target.kind !== "property" ||
        !LANES.has(expression.target.name)
    )
        return undefined;
    const object = unview(expression.target.object);
    return object.kind === "local" ? object.local : undefined;
}

/** Whether an object a program stores may change while the scene has it. */
function changesStoredColor(program: Pick<IrProgram, "functions">): boolean {
    const stores = new Map<IrLocal, number>();
    let unknown = false;
    const store = (value: IrExpression): void => {
        const color = unview(value);
        if (color.kind === "conditional") {
            store(color.then);
            store(color.otherwise);
        } else if (color.kind === "local")
            stores.set(color.local, (stores.get(color.local) ?? 0) + 1);
        else if (!objectFields(color)) unknown = true;
    };
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (expression.kind === "assign" && clearColorOf(expression.target))
                store(expression.value);
        });
    if (unknown || stores.size === 0) return unknown;

    /** Each stored local's uses, those a store or a lane is, and its changes no store follows. */
    const uses = new Map<IrLocal, number>();
    const change = (local: IrLocal | undefined, by: number): void => {
        if (local && stores.has(local))
            uses.set(local, (uses.get(local) ?? 0) + by);
    };
    const fresh = new Set<IrLocal>();
    const late = new Set<IrLocal>();
    const settled = new Set<IrExpression>();
    /** The changes right before a store: statements of its own block, one after the other. */
    const settle = ({ statements }: IrBlock): void => {
        statements.forEach((statement, index) => {
            const color = storedColor(statement);
            if (color?.kind !== "local" || stores.get(color.local) !== 1)
                return;
            for (let before = index - 1; before >= 0; before--) {
                const earlier = statements[before]!;
                const expression =
                    earlier.kind === "expression"
                        ? unview(earlier.value)
                        : undefined;
                if (!expression || changedLocal(expression) !== color.local)
                    return;
                settled.add(expression);
            }
        });
    };
    for (const fn of program.functions)
        walkFunction(fn, () => undefined, undefined, settle);
    for (const fn of program.functions)
        walkFunction(
            fn,
            (expression) => {
                if (expression.kind === "local") change(expression.local, 1);
                if (
                    expression.kind === "property" &&
                    LANES.has(expression.name)
                ) {
                    const object = unview(expression.object);
                    if (object.kind === "local") change(object.local, -1);
                }
                const changed = changedLocal(expression);
                change(changed, -1);
                if (changed && !settled.has(expression)) late.add(changed);
                if (
                    (expression.kind === "assign" ||
                        expression.kind === "update") &&
                    expression.target.kind === "local"
                )
                    late.add(expression.target.local);
            },
            (statement) => {
                if (
                    statement.kind === "declare" &&
                    statement.initializer &&
                    objectFields(statement.initializer)
                )
                    fresh.add(statement.local);
            },
        );
    return [...stores].some(
        ([local, count]) =>
            !fresh.has(local) || late.has(local) || uses.get(local) !== count,
    );
}
