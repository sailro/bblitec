/**
 * Conditional selectors: the tests and values several arms share, read once
 * before them (`selectorScope`, `factorConditionalArms`).
 */
import ts from "typescript";
import { namedFields } from "./literals.js";
import { handleOf, heldEquals, structOf } from "./intrinsics.js";
import type { IrExpression, IrFunction } from "./model.js";
import { engineCallName, objectFields, unview } from "./engine.js";
import { walkFunction } from "./walk.js";
import { engineHandleKind, presentEngineHandleKind } from "./storage.js";
import { constantOf } from "./constant-folding.js";
import type { ProgramEmitter } from "./emit-cpp.js";
import {
    type Spelled,
    type EngineBinding,
    type SelectorCachedRead,
    type Scope,
} from "./emit-spelled.js";
import { sameClosedTargets, sameIrExpr } from "./ir-equality.js";

/** Large case splits can repeat the entire selector for each consumer.
 * Only parameter tests are in scope at the start of the function body. */
export function selectorScope(
    this: ProgramEmitter,
    scope: Scope,
    branches: readonly { test: IrExpression }[],
): Scope | undefined {
    const fn = scope.function;
    // Keep short chains inline. A function creating its own engine
    // cannot refer to that local from the parameter prologue.
    if (
        branches.length < 16 ||
        fn === this.program.entry ||
        fn === this.engineProgram?.facts.engineLocal?.function ||
        fn.async ||
        fn.generator ||
        !this.openBlocks.includes(fn.body)
    )
        return undefined;
    if (!this.pureSelectorTests(branches, fn)) return undefined;
    scope.selectorReads ??= new Map();
    return { ...scope, selecting: true };
}

/**
 * Checks whether two distinct IR expressions have identical storage and
 * engine lowering metadata, so spelling one arm once is sound.
 */
export function sameLoweringMetadata(
    this: ProgramEmitter,
    a: IrExpression,
    b: IrExpression,
    scope: Scope,
): boolean {
    if (!heldEquals(this.heldOf(a), this.heldOf(b))) return false;
    if (
        this.storage.representation(a).kind !==
        this.storage.representation(b).kind
    )
        return false;
    if (this.storage.lenient(a) !== this.storage.lenient(b)) return false;
    if (this.storage.libraryClass(a) !== this.storage.libraryClass(b))
        return false;
    if (scope.factoredCalls?.get(a) !== scope.factoredCalls?.get(b))
        return false;
    if (this.engineProgram) {
        if (
            this.engineProgram.heldResults?.get(a) !==
            this.engineProgram.heldResults?.get(b)
        )
            return false;
        if (
            this.engineProgram.hasSiteSpecificLowering?.(a) ||
            this.engineProgram.hasSiteSpecificLowering?.(b)
        )
            return false;
    }
    if (a.kind === "property" && b.kind === "property") {
        const fa = this.storage.field(a);
        const fb = this.storage.field(b);
        if (
            (fa?.layout.id ?? -1) !== (fb?.layout.id ?? -1) ||
            (fa?.slot ?? -1) !== (fb?.slot ?? -1)
        )
            return false;
    } else if (
        (a.kind === "object" && b.kind === "object") ||
        (a.kind === "object-members" && b.kind === "object-members")
    ) {
        if (a.layout !== b.layout && structOf(this.heldOf(a)) === undefined)
            return false;
    } else if (a.kind === "call" && b.kind === "call") {
        const engineNameA = engineCallName(a);
        if (engineNameA !== engineCallName(b)) return false;
        if (this.engineProgram && engineNameA !== undefined) return false;
        if (this.storage.sealedMethod(a) !== this.storage.sealedMethod(b))
            return false;
        if (
            !sameClosedTargets(
                this.storage.closedMethodTargets(a),
                this.storage.closedMethodTargets(b),
            )
        )
            return false;
        if (
            !sameClosedTargets(
                this.storage.speculativeMethodTargets(a),
                this.storage.speculativeMethodTargets(b),
            ) ||
            !sameClosedTargets(
                this.storage.speculativeValueTargets(a),
                this.storage.speculativeValueTargets(b),
            )
        )
            return false;
    }
    return true;
}

/** Structural and lowering equivalence of two IR arm expressions before spelling. */
export function sameLoweredExpr(
    this: ProgramEmitter,
    a: IrExpression,
    b: IrExpression,
    scope: Scope,
): boolean {
    return sameIrExpr(a, b, 0, (ea, eb) =>
        this.sameLoweringMetadata(ea, eb, scope),
    );
}

/**
 * Whether property `name` has no user-defined getter anywhere in the
 * program, so repeated reads of `(local, name)` within one side-effect-free
 * selector evaluation can be lazily cached.
 */
export function isPureSelectorProperty(
    this: ProgramEmitter,
    name: string,
): boolean {
    if (this.selectorGetterNames === undefined) {
        const getters = new Set<string>();
        let dynamic = false;
        for (const cls of this.program.classes) {
            for (const [prop, acc] of cls.accessors)
                if (acc.get) getters.add(prop);
        }
        for (const fn of this.program.functions) {
            walkFunction(fn, (expr) => {
                if (expr.kind === "object-members") {
                    for (const member of expr.members) {
                        if (member.kind === "accessor" && member.get) {
                            const field = expr.layout.fields[member.field];
                            if (field) getters.add(field.name);
                            else dynamic = true;
                        }
                    }
                } else if (
                    expr.kind === "new-intrinsic" &&
                    expr.name === "Proxy"
                ) {
                    dynamic = true;
                } else if (
                    expr.kind === "call" &&
                    expr.callee.kind === "intrinsic" &&
                    expr.callee.name === "Object.create" &&
                    (expr.arguments.length >= 2 ||
                        expr.arguments.some((a) => a.spread))
                ) {
                    dynamic = true;
                } else if (
                    expr.kind === "call" &&
                    ((expr.callee.kind === "intrinsic" &&
                        (expr.callee.name ===
                            "Object.prototype.__defineGetter__" ||
                            expr.callee.name ===
                                "Object.prototype.__defineSetter__")) ||
                        (expr.callee.kind === "method" &&
                            (expr.callee.name === "__defineGetter__" ||
                                expr.callee.name === "__defineSetter__")))
                ) {
                    dynamic = true;
                } else if (
                    expr.kind === "call" &&
                    expr.callee.kind === "intrinsic" &&
                    (expr.callee.name === "Object.defineProperty" ||
                        expr.callee.name === "Object.defineProperties" ||
                        expr.callee.name === "Reflect.defineProperty")
                ) {
                    const descriptor =
                        expr.callee.name !== "Object.defineProperties" &&
                        expr.arguments.every((a) => !a.spread)
                            ? expr.arguments[2]?.value
                            : undefined;
                    // A property a literal gives its value has no getter.
                    if (descriptor && namedFields(descriptor)?.has("value"))
                        return;
                    const keyArg =
                        expr.callee.name === "Object.defineProperties" ||
                        expr.arguments.some((a) => a.spread)
                            ? undefined
                            : expr.arguments[1]?.value;
                    const keyConst = keyArg ? constantOf(keyArg) : undefined;
                    if (typeof keyConst?.value === "string")
                        getters.add(keyConst.value);
                    else dynamic = true;
                }
            });
        }
        this.selectorGetterNames = dynamic ? "any" : getters;
    }
    return (
        this.selectorGetterNames !== "any" &&
        !this.selectorGetterNames.has(name)
    );
}

/** Whether every selector branch test contains only side-effect-free test operations.
 * When `parameterFn` is given, only its parameters are accepted as locals. */
export function pureSelectorTests(
    this: ProgramEmitter,
    branches: readonly { test: IrExpression }[],
    parameterFn?: IrFunction,
): boolean {
    const eligible = (test: IrExpression): boolean => {
        const e = unview(test);
        switch (e.kind) {
            case "constant":
                return true;
            case "local":
                return (
                    parameterFn === undefined ||
                    parameterFn.parameters.some((p) => p.local === e.local)
                );
            case "property":
                return eligible(e.object);
            case "optional-chain":
                return eligible(e.value);
            case "logical":
            case "binary":
                return eligible(e.left) && eligible(e.right);
            case "unary":
                return eligible(e.operand);
            default:
                return false;
        }
    };
    return branches.every((b) => eligible(b.test));
}

/** Whether `expr` could be a DOM/host `EngineObject` whose property reads may invoke host getters. */
export function isHostOrEngineReceiver(
    this: ProgramEmitter,
    expr: IrExpression,
): boolean {
    const read = unview(expr);
    if (read.kind === "local" && this.probeHandleLocals.has(read.local))
        return true;
    const cached = this.hostOrEngineReceiverCache.get(expr);
    if (cached !== undefined) return cached;
    let result: boolean;
    if (
        this.engineTypeOf(expr, true) !== undefined ||
        handleOf(this.heldOf(expr)) !== undefined ||
        handleOf(this.heldOf(read)) !== undefined
    ) {
        result = true;
    } else {
        const hasEngineType = (type: ts.Type): boolean => {
            if (
                presentEngineHandleKind(type) !== undefined ||
                engineHandleKind(type) !== undefined
            )
                return true;
            if (type.isUnion() || type.isIntersection())
                return type.types.some(hasEngineType);
            return false;
        };
        result = hasEngineType(expr.type) || hasEngineType(read.type);
    }
    this.hostOrEngineReceiverCache.set(expr, result);
    return result;
}

/**
 * Strict soundness gate for hoisting lazily cached property read values
 * (`selectorValues`) across branches of a selector chain:
 * (a) every property read anywhere in the tests (including intermediate
 *     segments and sibling reads) must be a pure property with no getter
 *     and on a non-host/non-engine receiver,
 * (b) unary operators are restricted to `!`, `typeof`, and `void` (never
 *     `delete` or coercing `+`/`-`/`~`),
 * (c) binary operators are restricted to `===` and `!==` (plus logical
 *     `&&`, `||`, `??`).
 */
export function canHoistSelectorValues(
    this: ProgramEmitter,
    branches: readonly { test: IrExpression }[],
): boolean {
    const safe = (test: IrExpression): boolean => {
        const e = unview(test);
        switch (e.kind) {
            case "constant":
            case "local":
                return true;
            case "property":
                return (
                    this.isPureSelectorProperty(e.name) &&
                    !this.isHostOrEngineReceiver(e.object) &&
                    safe(e.object)
                );
            case "optional-chain":
                return safe(e.value);
            case "logical":
                return (
                    (e.operator === "&&" ||
                        e.operator === "||" ||
                        e.operator === "??") &&
                    safe(e.left) &&
                    safe(e.right)
                );
            case "binary":
                return (
                    (e.operator === "===" || e.operator === "!==") &&
                    safe(e.left) &&
                    safe(e.right)
                );
            case "unary":
                return (
                    (e.operator === "!" ||
                        e.operator === "typeof" ||
                        e.operator === "void") &&
                    safe(e.operand)
                );
            default:
                return false;
        }
    };
    return branches.every((b) => safe(b.test));
}

/** Lazy `std::optional<Value>` cache declarations for pure selector property reads. */
export function selectorValuePrologue(
    this: ProgramEmitter,
    selectorValues?: ReadonlyMap<string, SelectorCachedRead>,
): string[] {
    return [...(selectorValues?.values() ?? [])].flatMap(
        ({ valueName, getterName, receiver, key, cache }) => [
            `std::optional<bbl::ir::Value> ${valueName};`,
            `[[maybe_unused]] const auto ${getterName} = [&]() -> const bbl::ir::Value& { if (!${valueName}) ${valueName} = bbl::ir::get(${receiver}, ${key}, ${cache}); return *${valueName}; };`,
        ],
    );
}

/** Re-evaluate the ordered, short-circuiting tests on every use. Even when
 * all arms have one spelling, getters may run, mutate a parameter or throw. */
export function selectedBranch(
    this: ProgramEmitter,
    scope: Scope,
    branches: readonly { test: Spelled; then: string }[],
    otherwise: string,
    selectorValues?: ReadonlyMap<string, SelectorCachedRead>,
): string {
    const cached = this.selectorValuePrologue(selectorValues);
    const tests = branches.map(
        ({ test }, index) => `if (${test.cpp}) return ${index};`,
    );
    const select = this.dispatcher(
        scope,
        "select",
        `[&]() -> int {\n${[...cached, ...tests].join("\n")}\nreturn ${branches.length};\n}`,
    );
    if (branches.every(({ then }) => then === otherwise))
        return `static_cast<void>(${select}());\nreturn ${otherwise};`;
    const grouped = new Map<string, number[]>();
    for (let index = 0; index < branches.length; index++) {
        const then = branches[index]!.then;
        if (then === otherwise) continue;
        let indices = grouped.get(then);
        if (!indices) grouped.set(then, (indices = []));
        indices.push(index);
    }
    const cases = [...grouped].map(
        ([then, indices]) =>
            `${indices.map((index) => `case ${index}:`).join(" ")} return ${then};`,
    );
    return `switch (${select}()) {\n${cases.join("\n")}\ndefault: return ${otherwise};\n}`;
}

/**
 * Factors repeated post-creation uniform-default writes across arms of a
 * multi-variant conditional chain (`createShaderMaterial` case splits):
 * arms sharing the same post-creation spec and uniforms expression call a
 * single local `bbl_init_K` lambda instead of duplicating uniform writes
 * and PropertyCaches per variant.
 */
export function factorConditionalArms(
    this: ProgramEmitter,
    branchExprs: readonly IrExpression[],
    tailExpr: IrExpression,
    scope: Scope,
): {
    readonly map: Map<IrExpression, string>;
    readonly helpers: string[];
} {
    const map = new Map<IrExpression, string>();
    const helpers: string[] = [];
    const engineProgram = this.engineProgram;
    if (!engineProgram) return { map, helpers };
    interface Group {
        readonly key: string;
        readonly engineName: string;
        readonly hasUniformsField: boolean;
        readonly uniformsExpr: IrExpression;
        readonly calls: (IrExpression & { kind: "call" })[];
    }
    const groupsByKey = new Map<string, Group[]>();
    for (const arm of [...branchExprs, tailExpr]) {
        const call = unview(arm);
        if (call.kind !== "call") continue;
        const engineName = engineCallName(call);
        if (engineName === undefined) continue;
        const key = engineProgram.factoredCallKey?.(call);
        if (key === undefined) continue;
        const firstArg = call.arguments[0];
        if (!firstArg || firstArg.spread) continue;
        const extractedUniforms = objectFields(firstArg.value)?.get("uniforms");
        const hasUniformsField = extractedUniforms !== undefined;
        const uniformsExpr = extractedUniforms ?? firstArg.value;
        let list = groupsByKey.get(key);
        if (!list) {
            list = [];
            groupsByKey.set(key, list);
        }
        const existing = list.find(
            (g) =>
                g.hasUniformsField === hasUniformsField &&
                sameIrExpr(g.uniformsExpr, uniformsExpr),
        );
        if (existing) existing.calls.push(call);
        else
            list.push({
                key,
                engineName,
                hasUniformsField,
                uniformsExpr,
                calls: [call],
            });
    }
    for (const list of groupsByKey.values()) {
        for (const group of list) {
            if (group.calls.length < 2) continue;
            const rep = group.calls[0]!;
            const cachesBefore = this.caches.length;
            const tempsBefore = this.temporaries;
            const matParam = this.temporary();
            const bindings: EngineBinding[] = [];
            const { value: postCreate, awaitNode } = this.trackAwait(() => {
                const args = this.expandEngineArguments(
                    rep.arguments,
                    scope,
                    bindings,
                    false,
                    "A spread argument of an engine operation is not spelled.",
                );
                return this.engine(rep.node, scope).factoredPostCreate(
                    group.engineName,
                    args,
                    rep.node,
                    rep,
                    matParam,
                );
            });
            if (awaitNode !== undefined || bindings.length > 0 || !postCreate) {
                this.caches.length = cachesBefore;
                this.temporaries = tempsBefore;
                continue;
            }
            const initName = `bbl_init_${this.temporaries++}`;
            helpers.push(
                `const auto ${initName} = [&](const auto ${matParam}) { ${postCreate} return ${matParam}; };`,
            );
            for (const call of group.calls) map.set(call, initName);
        }
    }
    return { map, helpers };
}
