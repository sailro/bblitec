/**
 * What the modules of emission share: what a spelled expression is
 * (`Spelled`, `Operand`, `SpelledPlace`), the scope it is spelled in
 * (`Scope`), and the C++ of names, literals and held kinds.
 */
import { createHash } from "node:crypto";
import ts from "typescript";
import { keyIndex } from "../compiler/syntax.js";
import {
    doubleCpp,
    sanitizeCppIdentifier,
    stringLiteral,
} from "../cpp-literals.js";
import { sourceLocation } from "../source-location.js";
import {
    NATIVE_HANDLE_ARRAY_KINDS,
    SCENE_NODE_HANDLES,
    type EngineObjectKind,
} from "../compiler/data-types/handles.js";
import {
    optionalOf,
    closureOf,
    dictionaryOf,
    elementsOf,
    entriesOf,
    functionRefOf,
    handleOf,
    heldArray,
    heldClosure,
    heldDictionary,
    heldEntry,
    heldFunctionRef,
    heldHandle,
    heldMap,
    heldOptional,
    heldPromise,
    heldSet,
    heldStruct,
    heldTyped,
    heldVariant,
    isPrimitiveVariant,
    membersOf,
    promiseOf,
    structOf,
    typedOf,
    variantOf,
    type Held,
} from "./intrinsics.js";
import type {
    IrExpression,
    IrFunction,
    IrLocal,
    IrNativeStruct,
    IrRepresentation,
} from "./model.js";
import { unview } from "./engine.js";
import {
    cppPrecedence as CPP_PRECEDENCE,
    type CppPrecedence,
} from "../lowering/pinned-numeric-expression.js";
import { handleHoldsNull } from "../compiler/properties.js";

/**
 * Spell a `bbl::ir::LiteralValues` argument list: brace-initialized variadic
 * forwarding up to 256 items (move-only, static-analyzer transparent), and an
 * explicit reserved vector above that to stay below Clang's template-pack limit.
 */
export function literalValuesCpp(items: readonly string[]): string {
    if (items.length <= 256) return `{${items.join(", ")}}`;
    return `[&]() { bbl::ir::ObjectSlots values; values.reserve(${items.length}); ${items.map((item) => `values.emplace_back(${item});`).join(" ")} return bbl::ir::LiteralValues::from_slots(std::move(values)); }()`;
}

export const unboxedTypes: ReadonlyMap<Held, string> = new Map([
    ["number", "double"],
    ["string", "std::string"],
    ["boolean", "bool"],
    ["bigint", "bbl::js::BigInt"],
]);

/** Root local, receiver chain, and key for a direct non-optional property chain rooted at a local. */
export function directSelectorReadInfo(site: {
    readonly object: IrExpression;
    readonly name: string;
}):
    | {
          readonly key: string;
          readonly root: IrLocal;
          readonly receivers: readonly IrExpression[];
      }
    | undefined {
    const segments: string[] = [site.name];
    const receivers: IrExpression[] = [site.object];
    let current = unview(site.object);
    while (current.kind === "property") {
        if (current.optional) return undefined;
        segments.push(current.name);
        receivers.push(current.object);
        current = unview(current.object);
    }
    if (current.kind !== "local") return undefined;
    return {
        key: `local:${current.local.id}:${segments.reverse().join(".")}`,
        root: current.local,
        receivers,
    };
}

export function isSceneNodeBridge(
    a: EngineObjectKind | undefined,
    b: EngineObjectKind | undefined,
): boolean {
    const united = (kind: EngineObjectKind | undefined): boolean =>
        kind !== undefined && SCENE_NODE_HANDLES.includes(kind);
    return (
        (a === "scene-node" && united(b)) || (b === "scene-node" && united(a))
    );
}

export function held(representation: IrRepresentation): Held {
    switch (representation.kind) {
        case "number":
        case "string":
        case "boolean":
        case "bigint":
        case "void":
            return representation.kind;
        // Lightweight copyable/comparable engine handles with a single absent
        // kind (`T | null` or `T | undefined`) are held as `std::optional<Handle>`;
        // other absent engine objects remain dynamic (`bbl::ir::EngineObject`).
        // So does a render target that may be absent: its type also names a
        // texture a task publishes (a `bbl::RenderTextureRef`), which no
        // `bbl::RenderTargetHandle` holds and a texture slot takes boxed.
        case "handle":
            return representation.absent === "none"
                ? heldHandle(representation.handle)
                : representation.absent !== "both" &&
                    representation.handle !== "render-target" &&
                    NATIVE_HANDLE_ARRAY_KINDS.has(representation.handle)
                  ? heldOptional(
                        representation.absent,
                        heldHandle(representation.handle),
                    )
                  : "value";
        case "resource":
            return representation.absent === "none"
                ? heldHandle(representation.resource)
                : "value";
        case "struct":
            return heldStruct(representation.id);
        case "typed-array":
            return heldArray(held(representation.element));
        case "typed-map":
            return heldMap(
                held(representation.key),
                held(representation.value),
                representation.weak,
            );
        case "map-entry":
            return heldEntry(
                held(representation.key),
                held(representation.value),
            );
        case "typed-set":
            return heldSet(held(representation.key));
        case "typed-dictionary":
            return heldDictionary(held(representation.value));
        case "typed-numbers":
            return heldTyped(representation.type);
        case "closure":
            return heldClosure(representation.function);
        case "function-ref":
            return heldFunctionRef(
                representation.id,
                representation.parameters.map(held),
                held(representation.result),
            );
        case "data-view":
            return "dataview";
        case "json":
            return "json";
        case "promise":
            return heldPromise(held(representation.value));
        case "variant":
            return heldVariant(
                representation.members.map(held),
                representation.absent,
            );
        case "optional": {
            const value = held(representation.value);
            if (value === "value" || value === "void")
                throw new Error(`Storage holds no ${value} as optional.`);
            return heldOptional(representation.absent, value);
        }
        default:
            return "value";
    }
}

/** The invoker of a function value (`bbl::js::make_closure`) running `body` over its environment and arguments. */
export function dynamicInvoker(body: string): string {
    return `[]([[maybe_unused]] auto& environment, [[maybe_unused]] bbl::ir::Value self_, [[maybe_unused]] bbl::ir::Args arguments) -> bbl::ir::Value { ${body} }`;
}

/** A read's source location, for a refusal at run time. */
export function siteLiteral(node: ts.Node): string {
    const { file, line } = sourceLocation(node);
    return stringLiteral(`${file.fileName.split("/").at(-1)!}:${line}`);
}

/** Adds `key` to the own keys `object` keeps (`IrNativeStruct.keyed`). */
export function addKeyCpp(object: string, key: string): string {
    return `bbl::ir::add_key(${object}->keys_, ${stringLiteral(key)});`;
}

/** Whether `object` has `key` among the own keys it keeps. */
export function hasKeyCpp(object: string, key: string): string {
    return `${object}->keys_->find(${stringLiteral(key)}).has_value()`;
}

/** A native struct's member for field `name`, its `index` keeping it unique. */
export function nativeFieldName(name: string, index: number): string {
    return `f${index}_${identifier(name)}`;
}

/** Whether a native struct field has no C++ member slot: never written, dynamic, and in a literal-only struct group. */
export function isElidedNeverSetField(
    struct: IrNativeStruct,
    field: IrNativeStruct["fields"][number],
): boolean {
    return (
        struct.literalOnly === true &&
        field.neverSet === true &&
        field.representation.kind === "dynamic"
    );
}

/** Whether a read of a native struct's field gives `undefined` always: no literal of its group has it, or none sets it. */
export function isNeverSet(
    struct: IrNativeStruct,
    field: IrNativeStruct["fields"][number] | undefined,
): boolean {
    return field
        ? isElidedNeverSetField(struct, field)
        : struct.literalOnly === true;
}

/** Own property keys as JavaScript orders them: array indices ascending, then the rest in order. */
export function ownKeyOrder(names: readonly string[]): string[] {
    return [
        ...names
            .filter((key) => keyIndex(key) !== undefined)
            .sort((a, b) => keyIndex(a)! - keyIndex(b)!),
        ...names.filter((key) => keyIndex(key) === undefined),
    ];
}

/** The fields of a native struct that have a member slot, as JavaScript orders its keys. */
export function orderedFieldNames(struct: IrNativeStruct): string[] {
    return ownKeyOrder(
        struct.fields
            .filter((field) => !isElidedNeverSetField(struct, field))
            .map((field) => field.name),
    );
}

/** Whether a value is a native container: an array, a map, a set, a dictionary, a typed array, whose copies share its storage. */
export function containerOf(kind: Held): boolean {
    return (
        elementsOf(kind) !== undefined ||
        entriesOf(kind) !== undefined ||
        membersOf(kind) !== undefined ||
        dictionaryOf(kind) !== undefined ||
        typedOf(kind) !== undefined
    );
}

/** Whether a value is held natively: a struct reference, a typed array or map, a closure. */
export function nativeHeld(kind: Held): boolean {
    return (
        structOf(kind) !== undefined ||
        containerOf(kind) ||
        closureOf(kind) !== undefined ||
        functionRefOf(kind) !== undefined ||
        promiseOf(kind) !== undefined ||
        (variantOf(kind) !== undefined && !isPrimitiveVariant(kind)) ||
        kind === "dataview"
    );
}

/** Whether a value held as `kind` is never null or undefined: a plain primitive or native container. */
export function neverNullish(kind: Held): boolean {
    return (
        kind !== "value" &&
        kind !== "json" &&
        kind !== "void" &&
        optionalOf(kind) === undefined &&
        structOf(kind) === undefined &&
        variantOf(kind) === undefined &&
        !holdsNull(kind)
    );
}

/** Whether a value held as `kind` is a native handle whose sentinel is null (`handleHoldsNull`). */
export function holdsNull(kind: Held): boolean {
    const handle = handleOf(kind);
    return handle !== undefined && handleHoldsNull(handle);
}

/** Whether a value is never null or undefined: held as one that holds neither, read from no slot that may be empty. */
export function alwaysPresent(spelled: Spelled): boolean {
    return neverNullish(spelled.held) && spelled.emptySlot === undefined;
}

/** A C++ identifier fragment of a source name. */
export function identifier(name: string): string {
    return sanitizeCppIdentifier(name) || "anonymous";
}

/** A double as C++ (`doubleCpp`), a negative one parenthesized as an operand. */
export function numberLiteral(value: number): string {
    const spelled = doubleCpp(value);
    return value < 0 || Object.is(value, -0) ? `(${spelled})` : spelled;
}

/** An omitted precedence means primary. */
export function precedenceOf(spelled: {
    readonly precedence?: CppPrecedence;
}): CppPrecedence {
    return spelled.precedence ?? CPP_PRECEDENCE.primary;
}

/**
 * Renders `spelled` as an operand of a C++ context requiring at least
 * `minimum` precedence, wrapping in `(...)` only when strictly lower.
 */
export function asOperand(
    spelled: { readonly cpp: string; readonly precedence?: CppPrecedence },
    minimum: CppPrecedence,
): string {
    return precedenceOf(spelled) < minimum ? `(${spelled.cpp})` : spelled.cpp;
}

/** A spelled value and how it is held. */
export interface Spelled {
    readonly cpp: string;
    readonly held: Held;
    /** C++ operator precedence of `cpp` when not already primary (omitted = primary). */
    readonly precedence?: CppPrecedence;
    /** Whether `cpp` is a plain C++ identifier (a local, temporary, static field, or `self`). */
    readonly identifier?: true;
    /** Whether evaluating `cpp` is a pure literal constant that writes no state. */
    readonly simple?: true;
    /** Whether the value is only ever null or undefined where it is read (`IrStorage.holdsNothing`), as run time checks. */
    readonly nothing?: true;
    /** Whether `cpp` is a literal `null` or `undefined` constant (or empty optional standing for one). */
    readonly absent?: "null" | "undefined";
    /** What the empty handle `cpp` may be stands for, where `held` holds no absence (`IrStorage.emptySlot`). */
    readonly emptySlot?: "null" | "undefined";
    /**
     * A proven recursive fill's loop over `entities` (`mesh-walk-fill`): given
     * the target dynamic list's C++, returns the statement pushing the
     * container's packaged walk onto it.
     */
    readonly meshWalkFill?: (list: string, nativeMeshArray?: boolean) => string;
    /** A concatenation's operands (`bbl::js::concat`'s), which an enclosing one joins into its own. */
    readonly parts?: readonly string[];
    /**
     * A read's spelling as a `const bbl::ir::Value&` its consumer reads at
     * once in the same full expression (the receiver of another read),
     * borrowed where the runtime can (`get_in`, `element_in`).
     */
    readonly borrowed?: string;
    /** A read's spelling as a double, its undefined NaN (`IrStorage.lenient`). */
    readonly numeric?: string;
    /** A read's spelling as a double, checked to be one as `bbl::ir::unbox<double>` checks it. */
    readonly checked?: string;
    /** A native array's read, where `held` does not tell its undefined (a hole's, one past its end) from its null, or holds none: held so that it does. */
    readonly exact?: () => Spelled;
    /** Such a read's test for an absent value, which copies no element. */
    readonly isAbsent?: (which: "null" | "undefined" | "nullish") => string;
    /** The runtime arguments of the read of a native array's element that may be absent `cpp` is, up to its site (`presentCpp`). */
    readonly element?: string;
    /** A native element read unboxed directly as `held` without constructing a `Value`, throwing `Unsupported` out of range. */
    readonly directUnbox?: { readonly held: Held; readonly cpp: string };
    /** Whether `cpp` is a promise (`bbl::js::Promise`) of what `held` holds: an awaited call's, awaiting it gives that. */
    readonly promise?: true;
    /** The source node of an IR `await` emitted while spelling this value, if any. */
    readonly awaitNode?: ts.Node;
    /** Whether spelling this value emitted a narrowing conversion that may throw (`present_optional`, `unbox`). */
    readonly throws?: true;
    /** Whether `cpp` is the native struct `held` names itself (`native_N`), new and by value, where `held` is a reference to one (`StackStructs`). */
    readonly stack?: true;
}

/** A spelled value where a variable or an operation of its own, `cpp`, took it: what its first spelling told of it is gone. */
export function rebound(spelled: Spelled, cpp: string): Spelled {
    if (cpp === spelled.cpp) return spelled;
    const { held, absent, nothing, promise, emptySlot } = spelled;
    return {
        cpp,
        held,
        ...(absent ? { absent } : {}),
        ...(nothing ? { nothing } : {}),
        ...(promise ? { promise } : {}),
        ...(emptySlot ? { emptySlot } : {}),
    };
}

/** Whether a C++ value of the kind is numbers alone: its copy is one of them, its end nothing. */
export function copiesTrivially(kind: Held): boolean {
    const value = optionalOf(kind)?.value ?? kind;
    return value === "number" || value === "boolean";
}

/** Whether a variable holding the value may end later than the value would: its end does nothing. */
export function endsSilently(value: Spelled): boolean {
    return !value.promise && !value.stack && copiesTrivially(value.held);
}

/** An operand of an operation whose operands JavaScript evaluates left to right. */
export interface Operand extends Spelled {
    readonly node: ts.Node;
    /** Whether evaluating it may write what another operand reads, or throw. */
    readonly effects: boolean;
    /** Whether its effect is a throw alone: it writes nothing. */
    readonly onlyThrows?: boolean;
    /** Whether it reads nothing a write could change. */
    readonly constant: boolean;
    /** The local it reads, where it is a local's read. */
    readonly local?: IrLocal;
    /** The locals its evaluation assigns. */
    readonly assigns?: ReadonlySet<IrLocal>;
}

/** A native struct's field (`structField`). */
export interface StructField {
    readonly field: IrNativeStruct["fields"][number];
    readonly index: number;
    readonly cpp: string;
}

export interface JumpTarget {
    readonly kind: "loop" | "switch" | "labeled";
    readonly label: string | undefined;
    readonly breakName: string;
    readonly continueName: string;
    breakUsed: boolean;
    continueUsed: boolean;
    /** The finally frames around the target: a jump leaves those pushed after it through their blocks. */
    readonly finallyDepth: number;
}

/**
 * A `try` with a `finally` block whose guarded part is being spelled: as a
 * JavaScript completion record, it holds how the guarded part ended. A return,
 * a break or a continue that leaves it sets `completion` (0 normal, 1 return,
 * 2 + the index of a jump in `jumps`) and jumps to `label`, before the block;
 * after the block, the completion goes on to its target.
 */
export interface FinallyFrame {
    readonly label: string;
    readonly completion: string;
    /** The `std::optional` that holds the pending return's value. */
    readonly returned: string;
    returns: boolean;
    readonly jumps: {
        readonly target: JumpTarget;
        readonly kind: "break" | "continue";
    }[];
}

/** A tuple an engine operation reads lane by lane: bound once, before the call. */
export interface EngineBinding {
    readonly expression: IrExpression;
    readonly statements: readonly string[];
    /** The one name the statements declare, and the C++ it takes. */
    readonly read?: { readonly name: string; readonly cpp: string };
}

/** A lazily cached pure property read hoisted to the top of a selector lambda. */
export interface SelectorCachedRead {
    readonly valueName: string;
    readonly getterName: string;
    readonly receiver: string;
    readonly key: string;
    readonly cache: string;
}

/** Per-selector-chain map of lazily hoisted pure property reads. */
export interface SelectorValueCache {
    readonly entries: Map<string, SelectorCachedRead>;
    readonly localIndex: boolean;
    /** When present, only keys in this set are hoisted into the cache. */
    readonly allowedKeys?: ReadonlySet<string>;
}

/** The function whose body is being spelled. */
export interface Scope {
    readonly function: IrFunction;
    /** Helpers declared after the parameter prologue, keyed by their complete definition. */
    dispatchers?: Map<string, string>;
    /** Each selector read cache serves just one fixed property of one receiver. */
    selectorReads?: Map<string, string>;
    /** Lazily cached pure property reads hoisted to the top of the current selector lambda. */
    readonly selectorValues?: SelectorValueCache | undefined;
    readonly selecting?: true;
    /** Factored prepared engine calls mapped to their shared post-creation helper lambda name. */
    readonly factoredCalls?: ReadonlyMap<IrExpression, string>;
    readonly result: Held;
    /** Whether the body returns the native struct `result` names by value (`StackStructs.functions`). */
    readonly stackResult?: true;
    /** Whether `self`, the receiver, is in scope. */
    readonly self: boolean;
    /** The locals the body may name: its own, its parameters' and its captures. */
    readonly visible: ReadonlySet<IrLocal>;
    readonly targets: JumpTarget[];
    /** The finally frames around the statement being spelled, innermost last. */
    readonly finallies: FinallyFrame[];
    /** Whether the body is an async function's coroutine: it returns with `co_return`. */
    readonly async: boolean;
    /** Whether the body is a generator's coroutine: it yields with `co_yield` and returns with `co_return;`. */
    readonly generator: boolean;
    /**
     * The trailing argument a write or a delete takes: none in strict code
     * (the runtime's default), `Strictness::sloppy` in sloppy code, where a
     * failed one is ignored.
     */
    readonly strictness: string;
}

/** A place an assignment stores to: its operands evaluated once, then a read and a write. */
export interface SpelledPlace {
    readonly prelude: readonly string[];
    readonly read: string;
    readonly write: (value: string) => string;
    /** Optional unboxed `double` store, skipping Value boxing on numeric writes. */
    readonly writeNumber?: (value: string) => string;
    readonly held: Held;
    /** `read` of a place the program may never have written: absent there, where `read` refuses. */
    readonly absentRead?: Spelled;
    /** The store of `next` of its number, its place found once: `next` has no effect. */
    readonly update?: (next: (old: string) => string) => string;
    /** Target held kind for writes when different from `held` (e.g. dictionary reads return optional, writes take value). */
    readonly writeHeld?: Held;
    /** Whether `read` is the C++ lvalue `write` assigns. */
    readonly lvalue: boolean;
    /** The source node of an IR `await` emitted while spelling this place's prelude, if any. */
    readonly awaitNode?: ts.Node;
}

/** The absent constants, as dynamic values. */
export const NULL_VALUE_CPP = "bbl::ir::Value(bbl::js::Null{})";

export const UNDEFINED_VALUE_CPP = "bbl::ir::Value()";

/** An engine object kind as an unbox's TypeError names it ("a mesh", "an asset"). */
export function engineObjectLabel(kind: EngineObjectKind): string {
    return `${/^[aeiou]/.test(kind) ? "an" : "a"} ${kind}`;
}

/** The locals an expression names itself: read, stored, or reached by the function it makes or calls. */
export function namedLocals(expression: IrExpression): readonly IrLocal[] {
    switch (expression.kind) {
        case "local":
            return [expression.local];
        case "assign":
        case "update":
            return expression.target.kind === "local"
                ? [expression.target.local]
                : [];
        case "closure":
            return expression.function.captures;
        case "call":
            return expression.callee.kind === "function"
                ? expression.callee.function.captures
                : [];
        default:
            return [];
    }
}

/** An access site's inline cache: its accessor's name and the cache's kind. */
export interface CacheSite {
    readonly name: string;
    readonly kind: "PropertyCache" | "MethodCache";
}

/** The name of the inline caches of the translation unit at `path` (`siteCacheDeclarations`). */
export function siteCachesName(path: string): string {
    return `caches_${createHash("sha256").update(path).digest("hex").slice(0, 12)}`;
}
