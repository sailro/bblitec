/**
 * The C++ of statements: blocks and declarations, branches, loops, `try`,
 * and the jumps through them.
 */
import ts from "typescript";
import { stringLiteral } from "../cpp-literals.js";
import {
    optionalOf,
    dictionaryOf,
    elementsOf,
    entriesOf,
    entryOf,
    handleOf,
    heldEntry,
    heldEquals,
    membersOf,
    typedOf,
    type Held,
} from "./intrinsics.js";
import type {
    IrBlock,
    IrExpression,
    IrFunction,
    IrLocal,
    IrStatement,
} from "./model.js";
import { spellShaderViewDerivationCpp } from "./shader-material-views.js";
import { refuse, refusalUnit, statementUnit } from "./refusal.js";
import {
    isEngineStartStatement,
    isFrameYieldStatement,
    unview,
} from "./engine.js";
import { startContinuationHead } from "../compiler/engine-lifecycle.js";
import { walker } from "./walk.js";
import { mapIteration, objectEntriesOf } from "./storage.js";
import type { ProgramEmitter } from "./emit-cpp.js";
import {
    directSelectorReadInfo,
    type Operand,
    type JumpTarget,
    type FinallyFrame,
    type SelectorValueCache,
    type Scope,
    indentUnit,
    UNDEFINED_VALUE_CPP,
    indent,
    namedLocals,
} from "./emit-spelled.js";

/** Whether a block awaits or yields: its coroutine suspends inside it (a closure it makes is another function). */
function suspends(block: IrBlock): boolean {
    let found = false;
    walker(
        (expression) => {
            if (expression.kind === "await" || expression.kind === "yield")
                found = true;
        },
        (statement) => {
            if (statement.kind === "for-of" && statement.await) found = true;
        },
    ).block(block);
    return found;
}

/** The end of a C++ `try` that leaves in `into` whatever its body throws. */
function catchInto(into: string): string[] {
    return [
        "} catch (...) {",
        `${indentUnit}${into} = std::current_exception();`,
        "}",
    ];
}

/** `catchInto` for what a `finally` or an iterator close completes: a terminated realm runs neither. */
function catchCompletion(into: string): string[] {
    return [
        "} catch (const bbl::pal::WorkerTerminated&) {",
        `${indentUnit}throw;`,
        ...catchInto(into),
    ];
}

/** Whether `statement` names `local` (`namedLocals`). */
function readsLocal(statement: IrStatement, local: IrLocal): boolean {
    let reads = false;
    walker((expression) => {
        reads ||= namedLocals(expression).includes(local);
    }).block({ statements: [statement] });
    return reads;
}

/**
 * An expression made of statements: an immediately invoked lambda. A
 * coroutine cannot suspend inside it, so an `await` in `body` refuses.
 */
export function immediate(
    this: ProgramEmitter,
    type: string | undefined,
    body: string,
    bodyAwait: ts.Node | undefined,
    parameter: {
        readonly declaration: string;
        readonly argument: string;
    } = {
        declaration: "",
        argument: "",
    },
): string {
    if (bodyAwait !== undefined)
        refuse(
            bodyAwait,
            "An await inside an expression spelled as a lambda (a sequence of operands with effects, a compound assignment, `&&`/`||`/`??` past its first operand, an optional chain, an object literal with members, an array spread, a construction) is not spelled yet.",
        );
    return `[&](${parameter.declaration})${type ? ` -> ${type}` : ""} { ${body} }(${parameter.argument})`;
}

// ── statements ────────────────────────────────────────────────────

/**
 * A block's statements (`blockStatements`), its C++ block's extent
 * tracked: the engine's local, declared in it, is out of C++ scope once
 * it ends (`engineReference`).
 */
export function block(
    this: ProgramEmitter,
    block: IrBlock,
    scope: Scope,
): string[] {
    this.openBlocks.push(block);
    const checked = this.checkedBindings.size;
    try {
        return this.blockStatements(block, scope);
    } finally {
        this.openBlocks.pop();
        if (this.engineBlock === block) this.engineBlock = "closed";
        this.forgetCheckedBindings(checked);
    }
}

/** Forgets the checked bindings that joined after the first `count`: their C++ scope ended. */
export function forgetCheckedBindings(
    this: ProgramEmitter,
    count: number,
): void {
    const joined = [...this.checkedBindings.keys()].slice(count);
    for (const local of joined) this.checkedBindings.delete(local);
}

/**
 * Whether a function may keep the reference a read of a global's
 * binding gives: a constant held as a number, a boolean, a string or
 * a native array, whose reads no emission moves out of the statement
 * that spells them.
 */
export function checkedConstant(this: ProgramEmitter, local: IrLocal): boolean {
    if (
        !this.globals.has(local) ||
        this.statics.has(local) ||
        local.reassigned ||
        this.isEngineLocal(local) ||
        this.engineProgram?.facts.surfaceCanvases.has(local)
    )
        return false;
    const kind = this.localHeld(local);
    return (
        kind === "number" ||
        kind === "boolean" ||
        kind === "string" ||
        typedOf(kind) !== undefined ||
        elementsOf(kind) !== undefined
    );
}

/**
 * The checked constant (`checkedConstant`) whose read is the first
 * thing running a statement does that a program can observe: before
 * it, the statement reads only its function's own locals and the
 * constants every unit reads, and computes numbers from them.
 */
export function leadingBinding(
    this: ProgramEmitter,
    statement: IrStatement,
    fn: IrFunction,
): IrLocal | undefined {
    const scalar = (value: IrExpression): boolean => {
        const kind = this.heldOf(value);
        return kind === "number" || kind === "boolean";
    };
    const plain = (local: IrLocal): boolean =>
        this.constants.has(local) ||
        (local.function === fn &&
            !local.captured &&
            !this.globals.has(local) &&
            !this.isEngineLocal(local));
    // The constant an expression reads first, "none" where it runs
    // nothing a program observes, undefined where something else is first.
    const first = (value: IrExpression): IrLocal | "none" | undefined => {
        switch (value.kind) {
            case "constant":
                return "none";
            case "view":
                return first(value.value);
            case "local":
                return this.checkedConstant(value.local)
                    ? value.local
                    : plain(value.local)
                      ? "none"
                      : undefined;
            case "unary": {
                if (value.operator === "typeof" || value.operator === "void")
                    return undefined;
                const operand = first(value.operand);
                return operand === "none" && !scalar(value.operand)
                    ? undefined
                    : operand;
            }
            case "binary": {
                if (value.operator === "in" || value.operator === "instanceof")
                    return undefined;
                const left = first(value.left);
                if (left !== "none") return left;
                const right = first(value.right);
                if (right !== "none") return right;
                return scalar(value.left) && scalar(value.right)
                    ? "none"
                    : undefined;
            }
            case "logical": {
                const left = first(value.left);
                return left === "none" ? undefined : left;
            }
            case "conditional": {
                const test = first(value.test);
                return test === "none" ? undefined : test;
            }
            case "property": {
                if (value.optional) return undefined;
                const object = first(value.object);
                return object === "none" ? undefined : object;
            }
            case "element": {
                if (value.optional) return undefined;
                const object = first(value.object);
                if (object !== "none") return object;
                const index = first(value.index);
                return index === "none" ? undefined : index;
            }
            case "call": {
                const callee = value.callee;
                if (value.optional) return undefined;
                if (callee.kind === "intrinsic") {
                    // A method reads its receiver, which may throw,
                    // before its arguments.
                    if (callee.receiver !== undefined) {
                        const receiver = first(callee.receiver);
                        return receiver === "none" ? undefined : receiver;
                    }
                } else if (
                    callee.kind !== "function" ||
                    callee.receiver !== undefined
                )
                    return undefined;
                for (const argument of value.arguments) {
                    if (argument.spread) return undefined;
                    const given = first(argument.value);
                    if (given !== "none") return given;
                }
                return callee.kind === "intrinsic" &&
                    callee.name.startsWith("Math.") &&
                    callee.name !== "Math.random" &&
                    value.arguments.every((argument) => scalar(argument.value))
                    ? "none"
                    : undefined;
            }
            case "assign": {
                const target = value.target;
                if (
                    value.operator === "&&" ||
                    value.operator === "||" ||
                    value.operator === "??"
                )
                    return undefined;
                // An element store checks its object and key, and a
                // compound one reads the element, before the value.
                if (target.kind === "element") {
                    const object = first(target.object);
                    if (object !== "none") return object;
                    const index = first(target.index);
                    return index === "none" ? undefined : index;
                }
                if (target.kind !== "local" || !plain(target.local))
                    return undefined;
                const stored = first(value.value);
                return stored === "none" ? undefined : stored;
            }
            default:
                return undefined;
        }
    };
    const lead = (value: IrExpression | undefined): IrLocal | undefined => {
        const read = value && first(value);
        return read === "none" ? undefined : read;
    };
    switch (statement.kind) {
        case "expression":
            return lead(statement.value);
        case "declare":
            return this.constants.has(statement.local) ||
                this.storage.calledOnly(statement.local)
                ? undefined
                : lead(statement.initializer);
        case "return":
            return lead(statement.value);
        case "if":
            return lead(statement.test);
        case "loop":
            return statement.testAfter ? undefined : lead(statement.test);
        default:
            return undefined;
    }
}

/**
 * The statements that read a checked constant first
 * (`leadingBinding`), each with it: the first such statement of each
 * constant the statements from it on read again, in a function that
 * runs to its end in one go. The read is spelled once, ahead of the
 * statement, where JavaScript makes it; the reads after it, in the
 * statement's C++ scope, name its reference (`checkedBinding`), with
 * no check of a binding its first read found initialized.
 */
export function leadingBindings(
    this: ProgramEmitter,
    statements: readonly IrStatement[],
    scope: Scope,
): ReadonlyMap<IrStatement, IrLocal> {
    const leading = new Map<IrStatement, IrLocal>();
    const fn = scope.function;
    if (
        scope.selecting ||
        fn.async ||
        fn.generator ||
        fn === this.program.entry ||
        this.program.startup.includes(fn)
    )
        return leading;
    const found = new Set<IrLocal>();
    statements.forEach((statement, index) => {
        const local = this.leadingBinding(statement, fn);
        if (!local || found.has(local)) return;
        let reads = 0;
        walker((expression) => {
            if (expression.kind === "local" && expression.local === local)
                reads++;
        }).block({ statements: statements.slice(index) });
        if (reads < 2) return;
        found.add(local);
        leading.set(statement, local);
    });
    return leading;
}

/** The read of `local` ahead of the statement it leads (`leadingBindings`), none where the scope read it already. */
export function checkedBinding(
    this: ProgramEmitter,
    local: IrLocal,
    scope: Scope,
): string[] {
    if (this.checkedBindings.has(local)) return [];
    const name = this.temporary();
    this.checkedBindings.set(local, { name, function: scope.function });
    return [
        `[[maybe_unused]] auto& ${name} = ${this.localName(local)}.ref(${stringLiteral(local.name)});`,
    ];
}

/**
 * Emits a straight-line sequence of statements, applying pure `PropertyCache`
 * CSE across maximal side-effect-free runs of statements.
 */
export function spellStraightLine(
    this: ProgramEmitter,
    statements: readonly IrStatement[],
    scope: Scope,
    ownScope: boolean,
): string[] {
    // The statements' C++ scope is the block's own: a reference one
    // declares serves those after it (`leadingBindings`).
    const leading = ownScope
        ? this.leadingBindings(statements, scope)
        : undefined;
    const emitSingle = (statement: IrStatement, s: Scope): string[] =>
        refusalUnit(
            statementUnit(statement),
            () => {
                const local = s.selecting ? undefined : leading?.get(statement);
                if (!local) return this.statement(statement, s);
                const checked = this.checkedBindings.size;
                try {
                    return [
                        ...this.checkedBinding(local, s),
                        ...this.statement(statement, s),
                    ];
                } catch (error) {
                    // A refused statement spells nothing.
                    this.forgetCheckedBindings(checked);
                    throw error;
                }
            },
            () => [],
        );
    if (statements.length === 0 || scope.selectorValues)
        return statements.flatMap((s) => emitSingle(s, scope));

    interface StmtCseInfo {
        readonly pure: boolean;
        readonly declaredLocal?: IrLocal;
        readonly mutatedLocals: ReadonlySet<IrLocal>;
        readonly reads: readonly {
            readonly key: string;
            readonly root: IrLocal;
            readonly unconditional: boolean;
        }[];
    }

    const isPrimitiveHeld = (h: Held): boolean =>
        h === "number" || h === "string" || h === "boolean" || h === "bigint";
    const isPrimitiveOrOptionalHeld = (h: Held): boolean => {
        if (isPrimitiveHeld(h)) return true;
        const opt = optionalOf(h);
        return opt !== undefined && isPrimitiveHeld(opt.value);
    };

    const analyzeStmt = (stmt: IrStatement): StmtCseInfo => {
        if (
            stmt.kind !== "declare" &&
            stmt.kind !== "expression" &&
            stmt.kind !== "return"
        )
            return { pure: false, mutatedLocals: new Set(), reads: [] };
        const mutatedLocals = new Set<IrLocal>();
        const reads: {
            readonly key: string;
            readonly root: IrLocal;
            readonly unconditional: boolean;
        }[] = [];
        const walk = (expr: IrExpression, unconditional: boolean): boolean => {
            const e = unview(expr);
            switch (e.kind) {
                case "constant":
                case "local":
                case "this":
                case "closure":
                    return true;
                case "property": {
                    if (
                        !this.isPureSelectorProperty(e.name) ||
                        this.isHostOrEngineReceiver(e.object)
                    )
                        return false;
                    if (!walk(e.object, unconditional)) return false;
                    if (!e.optional) {
                        const info = directSelectorReadInfo(e);
                        if (
                            info &&
                            !this.celled(info.root) &&
                            info.receivers.every(
                                (r) => !this.isHostOrEngineReceiver(r),
                            )
                        )
                            reads.push({
                                key: info.key,
                                root: info.root,
                                unconditional,
                            });
                    }
                    return true;
                }
                case "element": {
                    const objHeld = this.heldOf(e.object);
                    const idxHeld = this.heldOf(e.index);
                    return (
                        (elementsOf(objHeld) !== undefined ||
                            typedOf(objHeld) !== undefined ||
                            dictionaryOf(objHeld) !== undefined) &&
                        (idxHeld === "number" || idxHeld === "string") &&
                        walk(e.object, unconditional) &&
                        walk(e.index, unconditional)
                    );
                }
                case "binary":
                    return (
                        (e.operator === "===" ||
                            e.operator === "!==" ||
                            (e.operator !== "instanceof" &&
                                e.operator !== "in" &&
                                isPrimitiveOrOptionalHeld(
                                    this.heldOf(e.left),
                                ) &&
                                isPrimitiveOrOptionalHeld(
                                    this.heldOf(e.right),
                                ))) &&
                        walk(e.left, unconditional) &&
                        walk(e.right, unconditional)
                    );
                case "unary":
                    return (
                        (e.operator === "!" ||
                            e.operator === "typeof" ||
                            e.operator === "void" ||
                            isPrimitiveOrOptionalHeld(
                                this.heldOf(e.operand),
                            )) &&
                        walk(e.operand, unconditional)
                    );
                case "logical":
                    return walk(e.left, unconditional) && walk(e.right, false);
                case "conditional":
                    return (
                        walk(e.test, unconditional) &&
                        walk(e.then, false) &&
                        walk(e.otherwise, false)
                    );
                case "optional-chain":
                    return walk(e.value, false);
                case "template":
                    return e.values.every(
                        (v) =>
                            isPrimitiveOrOptionalHeld(this.heldOf(v)) &&
                            walk(v, unconditional),
                    );
                case "array":
                    return e.elements.every(
                        (el) =>
                            !el ||
                            (!el.spread && walk(el.value, unconditional)),
                    );
                case "object":
                    return e.fields.every((v) => walk(v, unconditional));
                case "object-members":
                    return e.members.every(
                        (m) =>
                            m.kind === "field" && walk(m.value, unconditional),
                    );
                case "assign":
                    if (
                        e.target.kind === "local" &&
                        !this.celled(e.target.local) &&
                        (e.operator === undefined ||
                            (isPrimitiveHeld(this.heldOf(e.target.local)) &&
                                isPrimitiveHeld(this.heldOf(e.value))))
                    ) {
                        mutatedLocals.add(e.target.local);
                        const rhsUnconditional =
                            unconditional &&
                            e.operator !== "&&" &&
                            e.operator !== "||" &&
                            e.operator !== "??";
                        return walk(e.value, rhsUnconditional);
                    }
                    return false;
                case "update":
                    if (
                        e.target.kind === "local" &&
                        !this.celled(e.target.local) &&
                        isPrimitiveOrOptionalHeld(this.heldOf(e.target.local))
                    ) {
                        mutatedLocals.add(e.target.local);
                        return true;
                    }
                    return false;
                default:
                    return false;
            }
        };
        const ok =
            stmt.kind === "declare"
                ? !stmt.initializer || walk(stmt.initializer, true)
                : stmt.kind === "expression"
                  ? walk(stmt.value, true)
                  : !stmt.value || walk(stmt.value, true);
        if (!ok) return { pure: false, mutatedLocals: new Set(), reads: [] };
        return {
            pure: true,
            ...(stmt.kind === "declare" ? { declaredLocal: stmt.local } : {}),
            mutatedLocals,
            reads,
        };
    };

    const infos = statements.map(analyzeStmt);
    const out: string[] = [];
    let segStart = -1;
    let segRoots = new Set<IrLocal>();

    const flushSegment = (endExclusive: number): void => {
        if (segStart < 0 || segStart >= endExclusive) {
            segStart = -1;
            segRoots = new Set();
            return;
        }
        const excludedRoots = new Set<IrLocal>();
        for (let k = segStart; k < endExclusive; k++) {
            const info = infos[k]!;
            if (info.declaredLocal) excludedRoots.add(info.declaredLocal);
            for (const m of info.mutatedLocals) excludedRoots.add(m);
        }
        const counts = new Map<
            string,
            { count: number; unconditional: boolean }
        >();
        for (let k = segStart; k < endExclusive; k++) {
            for (const r of infos[k]!.reads) {
                if (excludedRoots.has(r.root)) continue;
                const prev = counts.get(r.key);
                if (prev) {
                    prev.count++;
                    if (r.unconditional) prev.unconditional = true;
                } else {
                    counts.set(r.key, {
                        count: 1,
                        unconditional: r.unconditional,
                    });
                }
            }
        }
        const allowedKeys = new Set<string>();
        for (const [key, stat] of counts)
            if (stat.count >= 2 && stat.unconditional) allowedKeys.add(key);

        if (allowedKeys.size === 0) {
            for (let k = segStart; k < endExclusive; k++)
                out.push(...emitSingle(statements[k]!, scope));
        } else {
            const selectorValues: SelectorValueCache = {
                entries: new Map(),
                localIndex: false,
                allowedKeys,
            };
            scope.selectorReads ??= new Map();
            scope.dispatchers ??= new Map();
            const cseScope: Scope = {
                ...scope,
                selectorValues,
                selecting: true,
            };
            const body: string[] = [];
            for (let k = segStart; k < endExclusive; k++)
                body.push(...emitSingle(statements[k]!, cseScope));
            if (selectorValues.entries.size > 0)
                out.push(...this.selectorValuePrologue(selectorValues.entries));
            out.push(...body);
        }
        segStart = -1;
        segRoots = new Set();
    };

    const lastReadIndex = new Map<IrLocal, number>();
    for (let i = 0; i < infos.length; i++) {
        const info = infos[i]!;
        if (!info.pure) continue;
        for (const r of info.reads) lastReadIndex.set(r.root, i);
    }

    for (let i = 0; i < statements.length; i++) {
        const info = infos[i]!;
        if (!info.pure) {
            flushSegment(i);
            out.push(...emitSingle(statements[i]!, scope));
            continue;
        }
        if (
            segStart >= 0 &&
            [...info.mutatedLocals].some((m) => segRoots.has(m))
        )
            flushSegment(i);
        if (segStart < 0) segStart = i;
        for (const r of info.reads) segRoots.add(r.root);
        const declaredUsedLater =
            info.declaredLocal !== undefined &&
            (lastReadIndex.get(info.declaredLocal) ?? -1) > i;
        if (
            declaredUsedLater ||
            info.mutatedLocals.size > 0 ||
            statements[i]!.kind === "return"
        )
            flushSegment(i + 1);
    }
    flushSegment(statements.length);
    return out;
}

/**
 * Emits an `if / else if / else` statement chain, hoisting repeated pure
 * `PropertyCache` reads across branch tests into a scoped lazy cache block.
 */
export function ifStatement(
    this: ProgramEmitter,
    statement: IrStatement & { kind: "if" },
    scope: Scope,
): string[] {
    const branches: { test: IrExpression; then: IrBlock }[] = [];
    let tail: IrBlock | undefined;
    let current: IrStatement & { kind: "if" } = statement;
    for (;;) {
        branches.push({ test: current.test, then: current.then });
        if (
            current.otherwise &&
            current.otherwise.statements.length === 1 &&
            current.otherwise.statements[0]!.kind === "if"
        ) {
            current = current.otherwise.statements[0]!;
            continue;
        }
        tail = current.otherwise;
        break;
    }
    let selectorValues: SelectorValueCache | undefined;
    if (branches.length >= 2 && this.canHoistSelectorValues(branches)) {
        const counts = new Map<string, number>();
        const countReads = (expr: IrExpression): void => {
            const e = unview(expr);
            switch (e.kind) {
                case "property": {
                    countReads(e.object);
                    if (!e.optional && this.isPureSelectorProperty(e.name)) {
                        const info = directSelectorReadInfo(e);
                        if (
                            info &&
                            info.receivers.every(
                                (r) => !this.isHostOrEngineReceiver(r),
                            )
                        )
                            counts.set(
                                info.key,
                                (counts.get(info.key) ?? 0) + 1,
                            );
                    }
                    return;
                }
                case "optional-chain":
                    countReads(e.value);
                    return;
                case "logical":
                case "binary":
                    countReads(e.left);
                    countReads(e.right);
                    return;
                case "unary":
                    countReads(e.operand);
                    return;
            }
        };
        for (const branch of branches) countReads(branch.test);
        const allowedKeys = new Set<string>();
        for (const [key, count] of counts) if (count >= 2) allowedKeys.add(key);
        if (allowedKeys.size > 0)
            selectorValues = {
                entries: new Map(),
                localIndex: false,
                allowedKeys,
            };
    }
    if (selectorValues) {
        scope.selectorReads ??= new Map();
        scope.dispatchers ??= new Map();
    }
    const testScope: Scope = selectorValues
        ? { ...scope, selectorValues, selecting: true }
        : scope;
    const tests = branches.map((b) => this.test(b.test, testScope));
    const lines: string[] = [];
    for (let i = 0; i < branches.length; i++) {
        const head =
            i === 0
                ? `if (${tests[i]!.cpp}) {`
                : `} else if (${tests[i]!.cpp}) {`;
        lines.push(head, ...indent(this.block(branches[i]!.then, scope)));
    }
    if (tail) lines.push("} else {", ...indent(this.block(tail, scope)));
    lines.push("}");
    if (selectorValues && selectorValues.entries.size > 0)
        return this.braced([
            ...this.selectorValuePrologue(selectorValues.entries),
            ...lines,
        ]);
    return lines;
}

/** The creations of the cells of the locals `block` declares that `admits` admits. */
export function declaredCells(
    this: ProgramEmitter,
    block: IrBlock,
    admits: (local: IrLocal) => boolean = () => true,
): string[] {
    return block.statements.flatMap((statement) =>
        statement.kind === "declare" &&
        this.celled(statement.local) &&
        admits(statement.local)
            ? [this.declaration(statement.local, undefined)]
            : [],
    );
}

/**
 * A block's statements, the cells of the captured locals it declares
 * created first: a closure may name a binding its block declares later,
 * or its own (a recursive arrow), and a loop body's are fresh each turn.
 */
export function blockStatements(
    this: ProgramEmitter,
    block: IrBlock,
    scope: Scope,
): string[] {
    const cells = this.declaredCells(
        block,
        (local) => !this.clauseShared.has(local),
    );
    // What follows spells a block's statements in continuations.
    const spelled = (statements: readonly IrStatement[]): string[] =>
        this.spellStraightLine(statements, scope, false);
    const whole = (): string[] => [
        ...cells,
        ...this.spellStraightLine(this.reachedStatements(block), scope, true),
    ];
    const start = block.statements.findIndex(isEngineStartStatement);
    const engineLocal = this.engineProgram?.facts.engineLocal;
    // A realm application awaits its engine's start instead.
    if (!engineLocal || this.engineProgram?.facts.realm) return whole();
    if (start < 0) {
        const tried = this.startingTry(block, scope);
        if (!tried) return whole();
        // The entry's last statement, a `try` whose block runs
        // `startEngine` at its top level: its finalizer a guard, run
        // where the continuation ends, or where a throw leaves first.
        const { statement, at } = tried;
        const body = statement.body.statements;
        const guard = this.temporary();
        const completion = this.temporary();
        const bodyCells = this.declaredCells(statement.body);
        return [
            ...cells,
            ...spelled(block.statements.slice(0, -1)),
            `auto ${guard} = bbl::js::finally([&]() {`,
            ...indent(this.block(statement.finalizer!, scope)),
            "});",
            ...bodyCells,
            ...spelled(body.slice(0, at)),
            startContinuationHead(
                this.engineReference(engineLocal, scope),
                "[&]",
            ),
            ...indent([
                `auto ${completion} = bbl::js::finally([&]() { ${guard}.run(); });`,
                ...spelled(body.slice(at + 1)),
            ]),
            "});",
            ...spelled([body[at]!]),
        ];
    }
    // `startEngine` runs the frame loop: what follows it runs after the
    // first frame, registered before it (`startContinuationHead`). What
    // follows an enclosing block would run after the loop ends.
    if (block !== scope.function.body)
        refuse(
            block.statements[start]!.kind === "expression"
                ? block.statements[start].value.node
                : scope.function.declaration,
            "A startEngine inside a nested block is not spelled yet.",
        );
    // A frame yield before the loop exists is no wait: that frame's work
    // is done before the statement after it runs. After it, each one
    // cuts the continuation: the rest runs at the next frame's drain.
    const before = block.statements
        .slice(0, start)
        .filter((statement) => !isFrameYieldStatement(statement));
    const segments: IrStatement[][] = [[]];
    for (const statement of block.statements.slice(start + 1))
        if (isFrameYieldStatement(statement)) segments.push([]);
        else segments.at(-1)!.push(statement);
    // A continuation's locals end with it, before the next one runs.
    segments.slice(0, -1).forEach((segment, index) => {
        const later = segments.slice(index + 1).flat();
        for (const statement of segment)
            if (
                statement.kind === "declare" &&
                (statement.local.captured ||
                    later.some((each) => readsLocal(each, statement.local)))
            )
                refuse(
                    statement.local.declaration,
                    "A local declared after startEngine and read past the next frame yield is not spelled yet.",
                );
    });
    const continuation = (index: number): string[] =>
        index === segments.length ||
        (index === segments.length - 1 && segments[index]!.length === 0)
            ? []
            : [
                  startContinuationHead(
                      this.engineReference(engineLocal, scope),
                      "[&]",
                  ),
                  ...indent([
                      ...spelled(segments[index]!),
                      ...continuation(index + 1),
                  ]),
                  "});",
              ];
    return [
        ...cells,
        ...spelled(before),
        ...continuation(0),
        ...spelled([block.statements[start]!]),
    ];
}

/**
 * An entry body whose last statement is a `try` with a finalizer and no
 * handler, its block running `startEngine` at its top level, nothing
 * after it yielding a frame, no `return` leaving it (a top-level `try`
 * no `break` or `continue` leaves): the statement and where its block
 * starts the engine; undefined for another block.
 */
export function startingTry(
    this: ProgramEmitter,
    block: IrBlock,
    scope: Scope,
):
    | {
          readonly statement: IrStatement & { kind: "try" };
          readonly at: number;
      }
    | undefined {
    const index = block.statements.findIndex(
        (each) =>
            each.kind === "try" &&
            each.body.statements.some(isEngineStartStatement),
    );
    const statement = block.statements[index];
    if (
        block !== scope.function.body ||
        index !== block.statements.length - 1 ||
        statement?.kind !== "try" ||
        !statement.finalizer ||
        statement.handler
    )
        return undefined;
    const body = statement.body.statements;
    const at = body.findIndex(isEngineStartStatement);
    let returns = false;
    for (const each of [statement.body, statement.finalizer])
        walker(
            () => undefined,
            (inner) => {
                if (inner.kind === "return") returns = true;
            },
        ).block(each);
    if (returns || body.slice(at + 1).some(isFrameYieldStatement))
        return refuse(
            body[at]!.kind === "expression"
                ? body[at].value.node
                : scope.function.declaration,
            "A startEngine inside a try whose block or finalizer returns, or yields a frame after it, is not spelled yet.",
        );
    return { statement, at };
}

export function braced(
    this: ProgramEmitter,
    lines: readonly string[],
): string[] {
    return ["{", ...indent(lines), "}"];
}

export function statement(
    this: ProgramEmitter,
    statement: IrStatement,
    scope: Scope,
): string[] {
    // One the entry's own body places (`block`) is spelled there.
    if (statement.kind === "expression" && isFrameYieldStatement(statement))
        return refuse(
            statement.value.node,
            "A frame yield other than in the body that runs startEngine, at its top level, is not spelled yet.",
        );
    switch (statement.kind) {
        case "expression": {
            const store = this.engineStore(statement.value, scope);
            if (store !== undefined) return [store];
            // A frozen particle system's column the run writes.
            const value = statement.value;
            const column =
                value.kind === "assign" &&
                value.target.kind === "element" &&
                this.engineProgram
                    ? this.engine(value.node, scope).particleColumnWrite(
                          value,
                          () => this.engineOperand(value.value, scope),
                      )
                    : undefined;
            if (column !== undefined) return [column];
            const component = this.engineVectorComponentStore(
                statement.value,
                scope,
            );
            if (component) return [...component];
            const set = this.engineVectorSet(statement.value, scope);
            if (set) return [...set];
            const method = this.engineMethodCall(statement.value, scope);
            if (method) return [method];
            if (statement.value.kind === "yield")
                return this.yieldStatement(statement.value, scope);
            const appended = this.stringAppend(statement.value, scope);
            if (appended) return [appended];
            const assigned = this.assignmentStatement(statement.value, scope);
            if (assigned !== undefined) return [...assigned];
            const updated = this.updateStatement(statement.value, scope);
            if (updated !== undefined) return [...updated];
            // Its value is discarded: spelled as it is naturally held.
            const discarded = this.unconverted(statement.value, scope);
            return [
                `${this.convertSpelled(discarded, "void", statement.value.node)};`,
            ];
        }
        case "declare": {
            const local = statement.local;
            // A struct on the stack, which the local's reads reach
            // through its address, as they reach a referenced one.
            if (statement.initializer && this.stackStructs.locals.has(local)) {
                const name = this.localName(local);
                const struct = this.stackStruct(statement.initializer, scope);
                return [
                    `[[maybe_unused]] ${this.spelledType(struct)} ${name}_struct = ${struct.cpp};`,
                    `[[maybe_unused]] ${this.spelledType(struct)}* const ${name} = &${name}_struct;`,
                ];
            }
            if (
                !local.reassigned &&
                statement.initializer &&
                this.nonDynamicEngineHandleObject(statement.initializer)
            ) {
                this.probeHandleLocals.add(local);
            }
            // A closure every read calls directly holds no value, nor a
            // static method's no read takes, whose promise no value
            // holds (`IrStorage.settled`).
            if (this.storage.calledOnly(local)) return [];
            // A constant every unit reads by value has nothing to run.
            if (this.constants.has(local)) return [];
            if (
                statement.initializer?.kind === "closure" &&
                this.storage.settled(statement.initializer.function)
            )
                return [];
            // `await createEngine(canvas)`: the native creation completes
            // before it returns; the
            // engine is held as its creation holds it, not as the promise
            // its call's type says.
            const created =
                statement.initializer && unview(statement.initializer);
            const creation =
                this.isEngineLocal(local) && created?.kind === "await"
                    ? this.unconverted(created.value, scope)
                    : undefined;
            const value = creation
                ? this.convertSpelled(
                      creation,
                      this.localHeld(local),
                      local.declaration,
                  )
                : statement.initializer &&
                  this.expression(
                      statement.initializer,
                      this.localHeld(local),
                      scope,
                  );
            // A captured local's cell is its block's (`block`).
            if (this.celled(local))
                return [
                    `${this.localName(local)}->init(${value ?? `${this.heldType(this.localHeld(local))}{}`});`,
                ];
            return [
                this.declaration(local, value),
                ...(this.isEngineLocal(local)
                    ? this.engineProgram!.engineCreated
                    : []),
            ];
        }
        case "block":
            return this.braced(this.block(statement.body, scope));
        case "if":
            return this.ifStatement(statement, scope);
        case "loop":
            return this.loop(statement, scope);
        case "for-of":
            return this.forOfStatement(statement, scope);
        case "for-in":
            return this.forInStatement(statement, scope);
        case "switch":
            return this.switchStatement(statement, scope);
        case "labeled":
            return this.withTarget(
                scope,
                "labeled",
                statement.label,
                (target) => [
                    ...this.braced(this.block(statement.body, scope)),
                    ...this.breakLabel(target),
                ],
            );
        case "break":
        case "continue":
            return this.jump(statement.kind, statement.label, scope);
        case "return":
            return this.returnStatement(statement.value, scope);
        case "throw":
            return [
                `bbl::ir::throw_value(${this.expression(statement.value, "value", scope)});`,
            ];
        case "try":
            return this.tryStatement(statement, scope);
    }
}

export function returnStatement(
    this: ProgramEmitter,
    value: IrExpression | undefined,
    scope: Scope,
): string[] {
    const node = value?.node ?? scope.function.declaration;
    if (scope.function === this.program.entry)
        refuse(node, "A return at a module's top level is not JavaScript.");
    if (scope.generator && value)
        refuse(
            node,
            "A generator's return value (its done result's value) is not spelled yet.",
        );
    const prefix: string[] = [];
    const derivation = this.engineProgram?.shaderViewDerivations?.get(
        scope.function,
    );
    if (derivation && value) {
        const ret = unview(value);
        if (ret.kind === "local" && ret.local === derivation.viewLocal) {
            const engineLocal = this.engineProgram?.facts.engineLocal;
            if (engineLocal) {
                const engineCpp = this.engineReference(engineLocal, scope);
                const viewSpelled = this.readLocal(
                    derivation.viewLocal,
                    scope,
                    node,
                );
                const viewCpp = this.convertSpelled(
                    viewSpelled,
                    { kind: "handle", handle: "material" },
                    node,
                );
                prefix.push(
                    ...spellShaderViewDerivationCpp(
                        derivation,
                        engineCpp,
                        viewCpp,
                        (local, want) => {
                            const sp = this.readLocal(local, scope, node);
                            if (want === "boolean") return this.truthy(sp).cpp;
                            return this.convertSpelled(sp, want, node);
                        },
                    ),
                );
            }
        }
    }
    const frame = scope.finallies.at(-1);
    if (frame) {
        const kind = this.returnedHeld(scope);
        const result =
            kind === "void"
                ? value
                    ? [
                          `static_cast<void>(${this.expression(value, undefined, scope)});`,
                      ]
                    : []
                : [
                      `${frame.returned} = ${value ? this.expression(value, kind, scope) : this.undefinedAs(kind, node)};`,
                  ];
        frame.returns = true;
        return [
            ...prefix,
            ...result,
            `${frame.completion} = 1;`,
            `goto ${frame.label};`,
        ];
    }
    if (scope.generator) return [...prefix, "co_return;"];
    if (scope.async) return [...prefix, ...this.asyncReturn(value, scope)];
    if (scope.stackResult && value)
        return [...prefix, `return ${this.stackStruct(value, scope).cpp};`];
    if (scope.result === "void") {
        if (!value) return [...prefix, "return;"];
        const discarded = this.unconverted(value, scope);
        return [
            ...prefix,
            `${this.convertSpelled(discarded, "void", value.node)};`,
            "return;",
        ];
    }
    return [
        ...prefix,
        value
            ? `return ${this.expression(value, scope.result, scope)};`
            : this.returnUndefined(scope.result, node),
    ];
}

/**
 * What a pending return holds: an async function's settles its promise
 * after the finally blocks; a generator's holds nothing.
 */
export function returnedHeld(this: ProgramEmitter, scope: Scope): Held {
    return scope.generator ? "void" : scope.result;
}

/**
 * `yield value` as a statement: the coroutine suspends with the value;
 * `yield* iterable` yields each value of the iteration, which closes
 * the delegate when the generator is closed during it.
 */
export function yieldStatement(
    this: ProgramEmitter,
    expression: IrExpression & { kind: "yield" },
    scope: Scope,
): string[] {
    if (!expression.delegate)
        return [
            `co_yield ${expression.value ? this.expression(expression.value, "value", scope) : UNDEFINED_VALUE_CPP};`,
        ];
    const iteration = this.temporary();
    const next = this.temporary();
    return this.braced([
        `bbl::ir::Iteration ${iteration}(${this.expression(expression.value!, "value", scope)});`,
        ...this.leavingIteration(iteration, scope, [
            `while (auto ${next} = ${iteration}.next()) co_yield std::move(*${next});`,
        ]),
    ]);
}

/**
 * An async function's return settles its promise: a returned promise is
 * adopted; a native result (`IrStorage.settled`) is no promise.
 */
export function asyncReturn(
    this: ProgramEmitter,
    value: IrExpression | undefined,
    scope: Scope,
): string[] {
    if (scope.result !== "value")
        return [
            `co_return ${value ? this.expression(value, scope.result, scope) : this.undefinedAs(scope.result, scope.function.declaration)};`,
        ];
    return [
        value
            ? `co_return bbl::ir::settlement(${this.expression(value, "value", scope)});`
            : "co_return bbl::ir::Value();",
    ];
}

export function withTarget(
    this: ProgramEmitter,
    scope: Scope,
    kind: JumpTarget["kind"],
    label: string | undefined,
    emit: (target: JumpTarget) => string[],
): string[] {
    const index = `${this.scopePrefix}${++this.labels}`;
    const target: JumpTarget = {
        kind,
        label,
        breakName: `break_${index}`,
        continueName: `continue_${index}`,
        breakUsed: false,
        continueUsed: false,
        finallyDepth: scope.finallies.length,
    };
    scope.targets.push(target);
    try {
        return emit(target);
    } finally {
        scope.targets.pop();
    }
}

/**
 * `break` and `continue` jump to labels after a body and after a loop: C++
 * has no labeled break. A jump out of finally frames goes through their blocks.
 */
export function jump(
    this: ProgramEmitter,
    kind: "break" | "continue",
    label: string | undefined,
    scope: Scope,
): string[] {
    const node = scope.function.declaration;
    const target = [...scope.targets]
        .reverse()
        .find((candidate) =>
            label !== undefined
                ? candidate.label === label
                : kind === "continue"
                  ? candidate.kind === "loop"
                  : candidate.kind !== "labeled",
        );
    if (!target)
        return refuse(
            node,
            `A ${kind}${label ? ` ${label}` : ""} without its target.`,
        );
    if (kind === "continue" && target.kind !== "loop")
        return refuse(node, `A continue whose label names no loop.`);
    return this.jumpThrough(scope.finallies.length, target, kind, scope);
}

/** A jump to `target` from inside the innermost `depth` finally frames of the scope. */
export function jumpThrough(
    this: ProgramEmitter,
    depth: number,
    target: JumpTarget,
    kind: "break" | "continue",
    scope: Scope,
): string[] {
    if (depth > target.finallyDepth) {
        const frame = scope.finallies[depth - 1]!;
        let index = frame.jumps.findIndex(
            (jump) => jump.target === target && jump.kind === kind,
        );
        if (index < 0) index = frame.jumps.push({ target, kind }) - 1;
        return [`${frame.completion} = ${2 + index};`, `goto ${frame.label};`];
    }
    if (kind === "continue") {
        target.continueUsed = true;
        return [`goto ${target.continueName};`];
    }
    target.breakUsed = true;
    return [`goto ${target.breakName};`];
}

/** A loop body with its `continue` label after it, where a continue jumps there. */
export function loopBody(
    this: ProgramEmitter,
    lines: readonly string[],
    target: JumpTarget,
): string[] {
    return target.continueUsed
        ? [...this.braced(lines), `${target.continueName}:;`]
        : [...lines];
}

export function breakLabel(this: ProgramEmitter, target: JumpTarget): string[] {
    return target.breakUsed ? [`${target.breakName}:;`] : [];
}

export function loop(
    this: ProgramEmitter,
    statement: IrStatement & { kind: "loop" },
    scope: Scope,
): string[] {
    return this.withTarget(scope, "loop", statement.label, (target) => {
        const test = statement.test
            ? this.test(statement.test, scope).cpp
            : "true";
        const update = statement.update
            ? `static_cast<void>(${this.expression(statement.update, undefined, scope)})`
            : "";
        const body = indent(
            this.loopBody(this.block(statement.body, scope), target),
        );
        return [
            ...(statement.testAfter
                ? ["do {", ...body, `} while (${test});`]
                : [`for (; ${test}; ${update}) {`, ...body, "}"]),
            ...this.breakLabel(target),
        ];
    });
}

/**
 * A loop over what an iteration gives (`bbl::ir::Iteration` of
 * `source`, a value), each bound to `local`; `skip` tests a value the
 * loop passes over.
 */
export function elementLoop(
    this: ProgramEmitter,
    source: string,
    local: IrLocal,
    body: IrBlock,
    label: string | undefined,
    scope: Scope,
    prelude: readonly string[] = [],
    skip?: (value: string) => string,
): string[] {
    const iteration = this.temporary();
    const next = this.temporary();
    return this.withTarget(scope, "loop", label, (target) => [
        "{",
        ...indent([
            ...prelude,
            `bbl::ir::Iteration ${iteration}(${source});`,
            ...this.leavingIteration(iteration, scope, [
                `while (auto ${next} = ${iteration}.next()) {`,
                ...indent([
                    ...(skip ? [`if (${skip(`*${next}`)}) continue;`] : []),
                    this.declaration(
                        local,
                        // The element moves into a local holding a
                        // value; another converts it.
                        this.localHeld(local) === "value"
                            ? `std::move(*${next})`
                            : this.convert(
                                  `*${next}`,
                                  "value",
                                  this.localHeld(local),
                                  local.declaration,
                              ),
                    ),
                    ...this.loopBody(this.block(body, scope), target),
                ]),
                "}",
            ]),
        ]),
        "}",
        ...this.breakLabel(target),
    ]);
}

/**
 * A loop over `iteration` in a generator's coroutine, where a yield
 * can close it (a return completion, `GeneratorClose`): what leaves
 * it is caught, so that `Iteration::leave` closes the delegate as the
 * completion requires, then rethrown. Elsewhere only a throw leaves
 * by an exception, which the iteration's destructor handles.
 */
export function leavingIteration(
    this: ProgramEmitter,
    iteration: string,
    scope: Scope,
    loop: readonly string[],
): string[] {
    if (!scope.generator) return [...loop];
    const pending = this.temporary();
    return [
        `std::exception_ptr ${pending};`,
        "try {",
        ...indent(loop),
        ...catchInto(pending),
        `${iteration}.leave(${pending});`,
        `if (${pending}) std::rethrow_exception(${pending});`,
    ];
}

/** `for...of` over an iterable: an array (its live length), a string's code points, a Map, a Set, a typed array, an iterator. */
export function forOfStatement(
    this: ProgramEmitter,
    statement: IrStatement & { kind: "for-of" },
    scope: Scope,
): string[] {
    if (statement.await) {
        const iteration = this.temporary();
        const step = this.temporary();
        const local = statement.local;
        const loop = (target: JumpTarget): string[] => [
            "while (true) {",
            ...indent([
                `const auto ${step} = co_await ${iteration}.next();`,
                `if (!${iteration}.takes(${step})) break;`,
                this.declaration(
                    local,
                    this.convert(
                        `*${step}.value`,
                        "value",
                        this.localHeld(local),
                        local.declaration,
                    ),
                ),
                ...this.loopBody(this.block(statement.body, scope), target),
            ]),
            "}",
            ...this.breakLabel(target),
        ];
        // Closing awaits, which no destructor can: it is the loop's
        // finalizer. Its error wins over all but a throw.
        return [
            "{",
            ...indent([
                `bbl::ir::AsyncIteration ${iteration}(${this.expression(statement.iterable, "value", scope)});`,
                ...this.finalized(
                    scope,
                    (pending) => [
                        "try {",
                        ...indent(
                            this.withTarget(
                                scope,
                                "loop",
                                statement.label,
                                loop,
                            ),
                        ),
                        ...catchCompletion(pending),
                    ],
                    (pending) => [
                        `if (${iteration}.open()) {`,
                        ...indent([
                            "try {",
                            `${indentUnit}static_cast<void>(co_await ${iteration}.close());`,
                            "} catch (...) {",
                            `${indentUnit}if (!bbl::js::is_throw_completion(${pending})) ${pending} = std::current_exception();`,
                            "}",
                        ]),
                        "}",
                    ],
                ),
            ]),
            "}",
        ];
    }
    const iterable = this.unwrapNativeHeld(this.heldOf(statement.iterable));
    const elements = elementsOf(iterable);
    if (elements) {
        // A native array's elements by index, to its live length, each
        // copied as read (`read_now`): the body may change the array.
        // A copy of the array shares its elements, so it only keeps the
        // array a reassigned binding held: a binding that keeps its
        // value is held by reference (`evaluatedOnce`), but a body that
        // suspends keeps its own handle.
        const values = this.temporary();
        const index = this.temporary();
        const local = statement.local;
        const bound = (read: string): string => {
            const array = statement.skipsHoles
                ? `bbl::js::array_without_holes(${read})`
                : read;
            return suspends(statement.body)
                ? `const auto ${values} = ${array};`
                : this.evaluatedOnce("auto", values, array, {
                      isConst: true,
                  });
        };
        // A local that holds undefined takes a hole's, NaN where it is
        // read as a number.
        const kind = this.localHeld(local);
        const item =
            kind !== "value" && heldEquals(kind, elements)
                ? {
                      cpp: `bbl::ir::read_now(${
                          elements === "number" &&
                          this.storage.lenientLocal(local)
                              ? `${values}[${index}]`
                              : `bbl::js::array_item${this.absentIsNull(elements) ? "<true>" : ""}(${values}, ${index})`
                      })`,
                      held: elements,
                  }
                : this.nativeElement(
                      values,
                      `static_cast<double>(${index})`,
                      elements,
                      kind,
                      local.declaration,
                  );
        return this.withTarget(scope, "loop", statement.label, (target) => [
            "{",
            ...indent([
                bound(this.expression(statement.iterable, iterable, scope)),
                `for (std::size_t ${index} = 0; ${index} < ${values}.size(); ++${index}) {`,
                ...indent([
                    this.declaration(
                        local,
                        this.convertSpelled(item, kind, local.declaration),
                    ),
                    ...this.loopBody(this.block(statement.body, scope), target),
                ]),
                "}",
            ]),
            "}",
            ...this.breakLabel(target),
        ]);
    }
    // A native dictionary's `Object.entries(dict)` destructured in `for...of`.
    const entriesDict =
        entryOf(this.localHeld(statement.local)) !== undefined
            ? objectEntriesOf(statement.iterable)
            : undefined;
    const dictHeld =
        entriesDict && this.unwrapNativeHeld(this.heldOf(entriesDict));
    const dictValue = dictHeld ? dictionaryOf(dictHeld) : undefined;
    if (entriesDict && dictHeld && dictValue) {
        const values = this.temporary();
        const member = this.temporary();
        const local = statement.local;
        return this.withTarget(scope, "loop", statement.label, (target) => [
            "{",
            ...indent([
                `const auto ${values} = bbl::ir::record_native_entries(${this.expression(entriesDict, dictHeld, scope)});`,
                `for (const auto& ${member} : ${values}) {`,
                ...indent([
                    this.declaration(
                        local,
                        this.convert(
                            member,
                            heldEntry("string", dictValue),
                            this.localHeld(local),
                            local.declaration,
                        ),
                    ),
                    ...this.loopBody(this.block(statement.body, scope), target),
                ]),
                "}",
            ]),
            "}",
            ...this.breakLabel(target),
        ]);
    }
    if (entriesDict && dictHeld === "json") {
        const values = this.temporary();
        const member = this.temporary();
        const local = statement.local;
        return this.withTarget(scope, "loop", statement.label, (target) => [
            "{",
            ...indent([
                `const auto ${values} = bbl::ir::json_native_entries(${this.expression(entriesDict, "json", scope)});`,
                `for (const auto& ${member} : ${values}) {`,
                ...indent([
                    this.declaration(
                        local,
                        this.convert(
                            member,
                            heldEntry("string", "json"),
                            this.localHeld(local),
                            local.declaration,
                        ),
                    ),
                    ...this.loopBody(this.block(statement.body, scope), target),
                ]),
                "}",
            ]),
            "}",
            ...this.breakLabel(target),
        ]);
    }
    if (iterable === "json") {
        const values = this.temporary();
        const member = this.temporary();
        const local = statement.local;
        return this.withTarget(scope, "loop", statement.label, (target) => [
            "{",
            ...indent([
                `const auto ${values} = ${this.expression(statement.iterable, "json", scope)};`,
                `for (const auto& ${member} : ${values}.elements()) {`,
                ...indent([
                    this.declaration(
                        local,
                        this.convert(
                            member,
                            "json",
                            this.localHeld(local),
                            local.declaration,
                        ),
                    ),
                    ...this.loopBody(this.block(statement.body, scope), target),
                ]),
                "}",
            ]),
            "}",
            ...this.breakLabel(target),
        ]);
    }
    // A native map's `keys()`/`values()` or a native set's `values()`/`keys()` (`mapIteration`).
    const iteration = mapIteration(statement.iterable);
    const iterReceiverHeld =
        iteration && this.unwrapNativeHeld(this.heldOf(iteration.receiver));
    const map =
        iteration && iterReceiverHeld && iteration.part !== "members"
            ? entriesOf(iterReceiverHeld)
            : undefined;
    const iterSetMembers =
        iteration && iterReceiverHeld && iteration.part === "members"
            ? membersOf(iterReceiverHeld)
            : undefined;
    const container =
        iteration && (map || iterSetMembers)
            ? iteration.receiver
            : statement.iterable;
    const entries = map || iterSetMembers ? undefined : entriesOf(iterable);
    const part =
        iteration && map
            ? iteration.part === "keys"
                ? "first"
                : "second"
            : undefined;
    const members =
        iteration && map
            ? iteration.part === "keys"
                ? map.key
                : map.value
            : (iterSetMembers ??
              membersOf(iterable) ??
              (entries && heldEntry(entries.key, entries.value)));
    if (members) {
        // A native set's members or a native map's entries (each a copy
        // of its key and value), keys or values, in insertion order,
        // live: one added during the loop is visited, one deleted before
        // its turn is not.
        const values = this.temporary();
        const member = this.temporary();
        const local = statement.local;
        return this.withTarget(scope, "loop", statement.label, (target) => [
            "{",
            ...indent([
                `const auto ${values} = ${this.expression(container, map || iterSetMembers ? iterReceiverHeld! : iterable, scope)};`,
                `for (const auto& ${member} : ${values}) {`,
                ...indent([
                    this.declaration(
                        local,
                        this.convert(
                            part ? `${member}.${part}` : member,
                            members,
                            this.localHeld(local),
                            local.declaration,
                        ),
                    ),
                    ...this.loopBody(this.block(statement.body, scope), target),
                ]),
                "}",
            ]),
            "}",
            ...this.breakLabel(target),
        ]);
    }
    const spelled = this.spell(statement.iterable, scope);
    // A proven recursive fill the reach folded into a packaged walk:
    // the loop over a container's `entities` whose body is the one
    // visit of each entity and the list.
    if (spelled.meshWalkFill) {
        const [visit] = statement.body.statements;
        const call =
            visit?.kind === "expression" ? unview(visit.value) : undefined;
        const list =
            call?.kind === "call" ? call.arguments[1]?.value : undefined;
        if (list) {
            const listHeld = this.unwrapNativeHeld(this.heldOf(list));
            const listElements = elementsOf(listHeld);
            const nativeMeshArray =
                listElements !== undefined && handleOf(listElements) === "mesh";
            return [
                spelled.meshWalkFill(
                    this.expression(
                        list,
                        nativeMeshArray ? listHeld : "value",
                        scope,
                    ),
                    nativeMeshArray,
                ),
            ];
        }
    }
    const list = this.converted(spelled, "value", statement.iterable.node);
    return this.elementLoop(
        statement.skipsHoles ? `bbl::ir::detail::without_holes(${list})` : list,
        statement.local,
        statement.body,
        statement.label,
        scope,
    );
}

/** `for...in` over the enumerable keys, skipping a key deleted before its turn. */
export function forInStatement(
    this: ProgramEmitter,
    statement: IrStatement & { kind: "for-in" },
    scope: Scope,
): string[] {
    const object = this.temporary();
    const kind = this.unwrapNativeHeld(this.heldOf(statement.object));
    if (kind === "json") {
        const key = this.temporary();
        const local = statement.local;
        return this.withTarget(scope, "loop", statement.label, (target) => [
            "{",
            ...indent([
                `const auto ${object} = ${this.expression(statement.object, "json", scope)};`,
                `for (const auto& ${key} : ${object}.for_in_keys()) {`,
                ...indent([
                    `if (!${object}.has_own(${key})) continue;`,
                    this.declaration(
                        local,
                        this.convert(
                            key,
                            "string",
                            this.localHeld(local),
                            local.declaration,
                        ),
                    ),
                    ...this.loopBody(this.block(statement.body, scope), target),
                ]),
                "}",
            ]),
            "}",
            ...this.breakLabel(target),
        ]);
    }
    if (dictionaryOf(kind)) {
        // A native dictionary's keys as JavaScript orders them, one
        // deleted before its turn skipped.
        const key = this.temporary();
        const local = statement.local;
        return this.withTarget(scope, "loop", statement.label, (target) => [
            "{",
            ...indent([
                `const auto ${object} = ${this.expression(statement.object, kind, scope)};`,
                `for (const auto& ${key} : bbl::ir::record_keys(${object})) {`,
                ...indent([
                    `if (!${object}.has(${key})) continue;`,
                    this.declaration(
                        local,
                        this.convert(
                            key,
                            "string",
                            this.localHeld(local),
                            local.declaration,
                        ),
                    ),
                    ...this.loopBody(this.block(statement.body, scope), target),
                ]),
                "}",
            ]),
            "}",
            ...this.breakLabel(target),
        ]);
    }
    return this.elementLoop(
        `bbl::ir::Value(bbl::ir::for_in_keys(${object}))`,
        statement.local,
        statement.body,
        statement.label,
        scope,
        [this.heldOperand(object, statement.object, scope)],
        (value) => `!bbl::ir::still_enumerable(${object}, ${value})`,
    );
}

/**
 * `switch`: the case tests run in order until one is strictly equal,
 * then every body from the matched case (or `default`) on, as cases
 * fall through. The cells of the locals its clauses share are created
 * first.
 */
export function switchStatement(
    this: ProgramEmitter,
    statement: IrStatement & { kind: "switch" },
    scope: Scope,
): string[] {
    const discriminant = this.spell(statement.discriminant, scope);
    const value = this.temporary();
    const selected = this.temporary();
    const subject: Operand = {
        cpp: value,
        held: discriminant.held,
        node: statement.discriminant.node,
        effects: false,
        constant: false,
    };
    const tests = statement.cases.flatMap((clause, index) =>
        clause.test
            ? [
                  `if (${this.strictEquality(subject, this.operand(clause.test, scope), clause.test.node).cpp}) ${selected} = ${index};`,
              ]
            : [],
    );
    const defaultIndex = statement.cases.findIndex(
        (clause) => clause.test === undefined,
    );
    const hoisted = statement.cases
        .flatMap((clause) => clause.body.statements)
        .find(
            (each) =>
                each.kind === "declare" &&
                this.clauseShared.has(each.local) &&
                ts.isFunctionDeclaration(each.local.declaration),
        );
    if (hoisted?.kind === "declare")
        refuse(
            hoisted.local.declaration,
            "A function one clause of a switch declares and another reads as a value is not spelled yet.",
        );
    return this.withTarget(scope, "switch", statement.label, (target) => [
        ...this.braced([
            this.evaluatedOnce("auto", value, discriminant.cpp, {
                isConst: true,
            }),
            ...statement.cases.flatMap((clause) =>
                this.declaredCells(clause.body, (local) =>
                    this.clauseShared.has(local),
                ),
            ),
            `std::size_t ${selected} = ${defaultIndex < 0 ? statement.cases.length : defaultIndex};`,
            ...(tests.length === 0 ? [] : [tests.join(" else ")]),
            ...statement.cases.flatMap((clause, index) => [
                `if (${selected} <= ${index}) {`,
                ...indent(this.block(clause.body, scope)),
                "}",
            ]),
        ]),
        ...this.breakLabel(target),
    ]);
}

/**
 * `try`: a source `catch` binds `bbl::ir::caught`, which lets what is no
 * JavaScript exception through; a `finally` block runs after the guarded
 * part however it ends, then rethrows what it caught or goes on with the
 * return, break or continue its frame holds; a terminated realm drops
 * the activation without it.
 */
export function tryStatement(
    this: ProgramEmitter,
    statement: IrStatement & { kind: "try" },
    scope: Scope,
): string[] {
    // The handler runs after the C++ handler, where a coroutine can
    // suspend; under a `finally`, in a C++ try of its own beside the
    // body's, not nested in another (clang's coroutine lowering crashes
    // on a suspension in nested C++ try blocks). `pending` takes what
    // the handler throws.
    const guarded = (pending?: string): string[] => {
        const body = this.block(statement.body, scope);
        if (!statement.handler)
            return pending
                ? ["try {", ...indent(body), ...catchCompletion(pending)]
                : body;
        const thrown = this.temporary();
        const caught = `bbl::ir::caught(${thrown})`;
        const local = statement.catchLocal;
        const handler = [
            local
                ? this.declaration(
                      local,
                      this.convert(
                          caught,
                          "value",
                          this.localHeld(local),
                          local.declaration,
                      ),
                  )
                : `static_cast<void>(${caught});`,
            ...this.block(statement.handler, scope),
        ];
        return [
            `std::exception_ptr ${thrown};`,
            "try {",
            ...indent(body),
            ...catchInto(thrown),
            `if (${thrown}) {`,
            ...indent(
                pending
                    ? ["try {", ...indent(handler), ...catchCompletion(pending)]
                    : handler,
            ),
            "}",
        ];
    };
    const { finalizer } = statement;
    return finalizer
        ? this.finalized(scope, guarded, () => this.block(finalizer, scope))
        : guarded();
}

/**
 * `body`, its C++ given where to leave what it throws, then the
 * `finalizer`'s, which runs however the body is left: by a throw, or by
 * a return, a break or a continue, which each go on after it.
 */
export function finalized(
    this: ProgramEmitter,
    scope: Scope,
    body: (pending: string) => string[],
    finalizer: (pending: string) => string[],
): string[] {
    const index = `${this.scopePrefix}${++this.labels}`;
    const frame: FinallyFrame = {
        label: `finally_${index}`,
        completion: `completion_${index}`,
        returned: `returned_${index}`,
        returns: false,
        jumps: [],
    };
    scope.finallies.push(frame);
    const pending = this.temporary();
    let inner: string[];
    try {
        inner = body(pending);
    } finally {
        scope.finallies.pop();
    }
    const kind = this.returnedHeld(scope);
    const completes = frame.returns || frame.jumps.length > 0;
    const last = finalizer(pending);
    const goesOn = (code: number, lines: readonly string[]): string[] => [
        `if (${frame.completion} == ${code}) {`,
        ...indent(lines),
        "}",
    ];
    return this.braced([
        `std::exception_ptr ${pending};`,
        ...(completes ? [`int ${frame.completion} = 0;`] : []),
        ...(frame.returns && kind !== "void"
            ? [`std::optional<${this.heldType(kind)}> ${frame.returned};`]
            : []),
        ...inner,
        ...(completes ? [`${frame.label}:;`] : []),
        ...last,
        `if (${pending}) std::rethrow_exception(${pending});`,
        ...(frame.returns ? goesOn(1, this.returnThrough(frame, scope)) : []),
        ...frame.jumps.flatMap((jump, code) =>
            goesOn(
                2 + code,
                this.jumpThrough(
                    scope.finallies.length,
                    jump.target,
                    jump.kind,
                    scope,
                ),
            ),
        ),
    ]);
}

/** A pending return after its finally block: through the enclosing frame, else out of the function. */
export function returnThrough(
    this: ProgramEmitter,
    frame: FinallyFrame,
    scope: Scope,
): string[] {
    const kind = this.returnedHeld(scope);
    const outer = scope.finallies.at(-1);
    if (outer) {
        outer.returns = true;
        return [
            ...(kind === "void"
                ? []
                : [`${outer.returned} = std::move(${frame.returned});`]),
            `${outer.completion} = 1;`,
            `goto ${outer.label};`,
        ];
    }
    if (scope.generator) return ["co_return;"];
    if (scope.async)
        return [
            scope.result === "value"
                ? `co_return bbl::ir::settlement(*${frame.returned});`
                : `co_return std::move(*${frame.returned});`,
        ];
    return [
        kind === "void" ? "return;" : `return std::move(*${frame.returned});`,
    ];
}
