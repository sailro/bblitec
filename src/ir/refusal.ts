import ts from "typescript";
import { CompileError, refusalClass } from "../compiler/compile-error.js";
import { sourceLocation } from "../source-location.js";
import type { IrStatement } from "./model.js";

/**
 * A construct the IR pipeline does not lower or spell, refused at the
 * source it comes from. `construct` is its class of refusals (`an object
 * spread`), which coverage reports group by.
 */
export class IrRefusal extends CompileError {
    /** What raised it: the origin {@link refusalOrigin} ran it in, else `language`. */
    public readonly origin: RefusalOrigin = origin;

    public constructor(
        public readonly site: ts.Node,
        public readonly construct: string,
        message: string,
        /**
         * In collect mode, the recorded refusal whose skipped unit declares
         * the binding this one reads: this refusal only follows from it.
         */
        public readonly cascadeOf?: RecordedRefusal,
    ) {
        const { file, line, character } = sourceLocation(site);
        super(file.fileName, line, character, message, "unsupported", site);
    }
}

/**
 * Where a refusal comes from: the engine's reach, generation facts and
 * spelling (`engine`), the browser host's document (`browser`), or the
 * language the pipeline lowers and spells.
 */
export type RefusalOrigin = "language" | "engine" | "browser";

/** The origin of the refusals raised now. */
let origin: RefusalOrigin = "language";

/** Runs `run` with the refusals it raises of `raised` origin. */
export function refusalOrigin<T>(raised: RefusalOrigin, run: () => T): T {
    const outer = origin;
    origin = raised;
    try {
        return run();
    } finally {
        origin = outer;
    }
}

/** Refuses an engine construct the pipeline does not reach or spell yet. */
export function refuseEngine(node: ts.Node, message: string): never {
    return refusalOrigin("engine", () => refuse(node, message));
}

/** Refuses an IR construct emission does not spell yet; its class is the message's shape. */
export function refuse(node: ts.Node, message: string): never {
    throw new IrRefusal(node, refusalClass(message), message);
}

/**
 * A refusal collect mode recorded, and the unit of source the stage
 * skipped for it: a statement, else a function body, else a declaration.
 */
export interface RecordedRefusal {
    readonly refusal: IrRefusal;
    readonly unit: ts.Node;
}

/** What a run in collect mode recorded. */
export interface CollectedRefusals<T> {
    /** The run's value; undefined when a refusal no unit encloses stopped it. */
    readonly value: T | undefined;
    readonly refusals: readonly RecordedRefusal[];
    /** The refusal no unit enclosed, which stopped the run. */
    readonly stopped?: IrRefusal;
}

/** The refusals of the running collection; undefined outside one, where a refusal throws. */
let collecting: RecordedRefusal[] | undefined;

/**
 * Runs the IR stages in collect mode: a refusal inside a unit (each
 * stage's {@link refusalUnit}) is recorded and the unit skipped, so the
 * stages continue over the rest of the program. Off by default.
 */
export function collectRefusals<T>(run: () => T): CollectedRefusals<T> {
    if (collecting) throw new Error("IR refusals are already being collected.");
    return trialRefusals(run);
}

/**
 * Runs `run` in collect mode with a collection of its own, whether or not
 * one runs: a stage's attempt it may run again, its refusals kept only
 * when it commits them (`commitRefusals`).
 */
export function trialRefusals<T>(run: () => T): CollectedRefusals<T> {
    const outer = collecting;
    const refusals: RecordedRefusal[] = [];
    collecting = refusals;
    try {
        return { value: run(), refusals };
    } catch (error) {
        if (!(error instanceof IrRefusal)) throw error;
        return { value: undefined, refusals, stopped: error };
    } finally {
        collecting = outer;
    }
}

/**
 * A trial's value, its refusals committed as the run would have raised
 * them: into the running collection, else the first thrown.
 */
export function commitRefusals<T>(trial: CollectedRefusals<T>): T | undefined {
    const first = collecting ? undefined : trial.refusals[0]?.refusal;
    collecting?.push(...trial.refusals);
    if (first) throw first;
    if (trial.stopped) throw trial.stopped;
    return trial.value;
}

/**
 * A stage's unit of source: `lower` lowers or spells it. Outside collect
 * mode this is `lower()`. In collect mode, a refusal inside it is recorded
 * against `unit` (by default the statement enclosing the refusal's site)
 * and `skipped` stands in for the unit's result, leaving the stage's
 * state as if the unit were not there.
 */
export function refusalUnit<T>(
    unit: ts.Node | undefined,
    lower: () => T,
    skipped: () => T,
): T {
    const refusals = collecting;
    if (!refusals) return lower();
    try {
        return lower();
    } catch (error) {
        if (!(error instanceof IrRefusal)) throw error;
        refusals.push({
            refusal: error,
            unit: unit ?? enclosingStatement(error.site),
        });
        return skipped();
    }
}

/** In collect mode, the recorded refusal whose skipped unit holds `node`. */
export function skippedUnitOf(node: ts.Node): RecordedRefusal | undefined {
    const file = node.getSourceFile();
    return collecting?.find(
        ({ unit }) =>
            unit.getSourceFile() === file &&
            unit.pos <= node.pos &&
            node.end <= unit.end,
    );
}

/**
 * The source unit an IR statement lowers from: the statement holding the
 * first source node it evaluates, or undefined for one with none (a
 * `break`), whose refusal's site names the unit.
 */
export function statementUnit(statement: IrStatement): ts.Node | undefined {
    const anchor = statementAnchor(statement);
    return anchor && enclosingStatement(anchor);
}

function statementAnchor(statement: IrStatement): ts.Node | undefined {
    switch (statement.kind) {
        case "expression":
        case "throw":
            return statement.value.node;
        case "declare":
            return statement.initializer?.node ?? statement.local.declaration;
        case "if":
            return statement.test.node;
        case "loop":
            return statement.test?.node ?? statement.update?.node;
        case "for-of":
            return statement.iterable.node;
        case "for-in":
            return statement.object.node;
        case "switch":
            return statement.discriminant.node;
        case "return":
            return statement.value?.node;
        case "block":
        case "labeled":
        case "try":
            return (
                statement.body.statements[0] &&
                statementAnchor(statement.body.statements[0])
            );
        case "break":
        case "continue":
            return undefined;
    }
}

/** The statement or class member holding `site`, or a concise arrow body. */
function enclosingStatement(site: ts.Node): ts.Node {
    return (
        ts.findAncestor(
            site,
            (node) =>
                ts.isStatement(node) ||
                ts.isClassElement(node) ||
                (node.parent !== undefined &&
                    ts.isArrowFunction(node.parent) &&
                    node === node.parent.body),
        ) ?? site.getSourceFile()
    );
}
