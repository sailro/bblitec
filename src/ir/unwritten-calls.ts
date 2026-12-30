import type ts from "typescript";
import {
    holdsOnly,
    isArrayOrTupleType,
    mayBeFunction,
    unionMembers,
} from "../compiler/type-facts.js";
import {
    convertedOperands,
    primitiveType,
    primitiveValue,
    type PlainObject,
} from "./effects.js";
import {
    ITERATOR_FIELD,
    getterProperty,
    isCopy,
    unview,
    type IrExpression,
    type IrProgram,
} from "./model.js";
import { engineHandleKind } from "../compiler/data-types/pinned-handles.js";
import { walkFunction } from "./walk.js";

/**
 * The code of a program the language runs where the source writes no call:
 * accessors, conversions to a primitive or to JSON (`toString`, `toJSON`)
 * and iterators (a generator's, `[Symbol.iterator]`'s).
 */
export interface UnwrittenCalls {
    /** The names the program's accessors run for: its classes' and its object literals'. */
    readonly accessors: ReadonlySet<string>;
    /** Whether an object has a getter, one its literal holds as a function included (`getterField`). */
    readonly getters: boolean;
    readonly conversions: boolean;
    readonly iterators: boolean;
}

/** The names of the methods a conversion of an object calls. */
const CONVERSIONS: ReadonlySet<string> = new Set([
    "toJSON",
    "toLocaleString",
    "toString",
    "valueOf",
]);

export function unwrittenCalls(program: IrProgram): UnwrittenCalls {
    const names = new Set(
        program.classes.flatMap((cls) => [
            ...cls.methods.keys(),
            ...cls.statics.keys(),
        ]),
    );
    const accessors = new Set(
        program.classes.flatMap((cls) => [...cls.accessors.keys()]),
    );
    let getters = false;
    // A key only the run knows may be `Symbol.iterator` or `Symbol.toPrimitive`.
    let keyed = program.classes.some((cls) => cls.keyedMethods.length > 0);
    let generators = false;
    for (const fn of program.functions) {
        generators ||= fn.generator;
        walkFunction(fn, (value) => {
            if (value.kind === "object" || value.kind === "object-members")
                for (const { name } of value.layout.fields) {
                    names.add(name);
                    getters ||= getterProperty(name) !== undefined;
                }
            if (value.kind === "object-members")
                for (const member of value.members) {
                    keyed ||= member.kind === "keyed";
                    if (member.kind === "accessor")
                        accessors.add(value.layout.fields[member.field]!.name);
                }
            if (value.kind !== "assign") return;
            const { target } = value;
            if (target.kind === "property") names.add(target.name);
            keyed ||=
                target.kind === "element" &&
                !holdsOnly(target.index.type, ["number"]) &&
                mayBeFunction(value.value.type);
        });
    }
    return {
        accessors,
        getters: getters || accessors.size > 0,
        conversions: keyed || [...CONVERSIONS].some((name) => names.has(name)),
        iterators: generators || keyed || names.has(ITERATOR_FIELD),
    };
}

/** Whether a type is of lists of primitives alone. */
const isPrimitiveList = (type: ts.Type): boolean =>
    isArrayOrTupleType(type) &&
    unionMembers(type).every((list) => {
        const element = list.getNumberIndexType();
        return element !== undefined && primitiveType(element);
    });

/** Whether the code of a program may run where a value is read whole: it is an object that is none of the engine's nor a list of primitives, nor one made there of nothing else. */
function holdsCode(value: IrExpression): boolean {
    const read = unview(value);
    if (read.kind === "object") return read.fields.some(holdsCode);
    if (read.kind === "array")
        return read.elements.some((each) => holdsCode(each.value));
    return (
        !primitiveValue(read) &&
        !isPrimitiveList(read.type) &&
        engineHandleKind(read.type) === undefined
    );
}

/** Whether making a primitive of a value may run code of the program. */
export const convertsByCode = (
    value: IrExpression,
    { conversions }: Pick<UnwrittenCalls, "conversions">,
): boolean => conversions && holdsCode(value);

/**
 * Whether evaluating the expression itself, once its operands are, may run
 * code of the program no call of it names (`UnwrittenCalls`): it converts
 * an object to a primitive, iterates one, copies its properties, or gives
 * it to the library or the engine, which may do any of them.
 */
export function runsUnwritten(
    value: IrExpression,
    { getters, conversions, iterators }: UnwrittenCalls,
    isPlain?: PlainObject,
): boolean {
    if (!getters && !conversions && !iterators) return false;
    if (
        convertedOperands(value).some((each) =>
            convertsByCode(each, { conversions }),
        )
    )
        return true;
    switch (value.kind) {
        case "assign":
        case "update":
            return (
                (getters && value.target.kind !== "local") ||
                (conversions && value.kind === "update") ||
                (conversions &&
                    value.kind === "assign" &&
                    value.operator !== undefined &&
                    holdsCode(value.value))
            );
        case "iterated":
            return iterators && !isArrayOrTupleType(value.value.type);
        case "array":
            return (
                iterators &&
                value.elements.some(
                    (each) =>
                        each.spread && !isArrayOrTupleType(each.value.type),
                )
            );
        case "object-members":
            return (
                getters &&
                value.members.some(
                    (member) =>
                        isCopy(member) &&
                        holdsCode(member.value) &&
                        !isPlain?.(member.value, undefined),
                )
            );
        case "call":
            return (
                value.arguments.some((each) => holdsCode(each.value)) ||
                (value.callee.kind === "intrinsic" &&
                    value.callee.receiver !== undefined &&
                    holdsCode(value.callee.receiver))
            );
        default:
            return false;
    }
}
