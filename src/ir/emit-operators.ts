/**
 * The C++ of operators, tests, equality, `instanceof` and templates.
 */
import ts from "typescript";
import { nullability } from "../compiler/type-facts.js";
import { stringLiteral, stringViewLiteral } from "../cpp-literals.js";
import { domInstanceOfCpp } from "../compiler/dom-targets.js";
import { jsConcat } from "../compiler/js-cpp-spelling.js";
import {
    exponentiationCall,
    jsBitwiseCall,
    jsBitwiseNotCall,
    pinnedRemainderCall,
} from "../lowering/pinned-operators.js";
import {
    IR_GLOBAL_CLASSES,
    optionalOf,
    closureOf,
    dictionaryOf,
    elementsOf,
    formatHeld,
    functionRefOf,
    handleOf,
    heldEquals,
    heldHandle,
    promiseOf,
    structOf,
    variantOf,
    type Held,
} from "./intrinsics.js";
import type {
    IrBinaryOperator,
    IrExpression,
    IrLogicalOperator,
    IrUnaryOperator,
} from "./model.js";
import { assertedPresent, EQUALITY_OPERATORS } from "./model.js";
import { refuse } from "./refusal.js";
import { generationValue, unview } from "./engine.js";
import { answersSceneNodeIn } from "./scene-node-reads.js";
import {
    cppPrecedence as CPP_PRECEDENCE,
    type CppPrecedence,
} from "../lowering/pinned-numeric-expression.js";
import { constantOf } from "./constant-folding.js";
import { namesStorage, readOften, type InPlace } from "../cpp-in-place.js";
import type { ProgramEmitter } from "./emit-cpp.js";
import { convertsByCode } from "./unwritten-calls.js";
import {
    unboxedTypes,
    isSceneNodeBridge,
    containerOf,
    nativeHeld,
    endsSilently,
    neverNullish,
    alwaysPresent,
    rebound,
    holdsNull,
    precedenceOf,
    asOperand,
    type Spelled,
    type Operand,
    type Scope,
    NULL_VALUE_CPP,
    UNDEFINED_VALUE_CPP,
} from "./emit-spelled.js";

/** The one absent value a type admits (`T | null`, `T | undefined`), if one. */
function structAbsent(
    type: ts.Type | undefined,
): "null" | "undefined" | undefined {
    if (!type) return undefined;
    const absent = nullability(type);
    return absent.null === absent.undefined
        ? undefined
        : absent.null
          ? "null"
          : "undefined";
}

const bitwiseKinds: ReadonlyMap<IrBinaryOperator, ts.SyntaxKind> = new Map([
    ["<<", ts.SyntaxKind.LessThanLessThanToken],
    [">>", ts.SyntaxKind.GreaterThanGreaterThanToken],
    [">>>", ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken],
    ["&", ts.SyntaxKind.AmpersandToken],
    ["|", ts.SyntaxKind.BarToken],
    ["^", ts.SyntaxKind.CaretToken],
]);

const relationalHelpers: ReadonlyMap<IrBinaryOperator, string> = new Map([
    ["<", "less"],
    [">", "greater"],
    ["<=", "less_equal"],
    [">=", "greater_equal"],
]);

/** `!operand` as a boolean expression, parenthesizing only below unary precedence. */
export function negateTest(this: ProgramEmitter, operand: Spelled): Spelled {
    return {
        cpp: `!${asOperand(operand, CPP_PRECEDENCE.unary)}`,
        held: "boolean",
        precedence: CPP_PRECEDENCE.unary,
        ...(operand.awaitNode ? { awaitNode: operand.awaitNode } : {}),
    };
}

/**
 * `left && right` or `left || right` as a boolean expression: parenthesizes
 * operands where C++ grammar or `-Wlogical-op-parentheses` (`&&` inside
 * `||`) requires it, without redundant outer parentheses.
 */
function combineLogicalTest(
    operator: "&&" | "||",
    left: Spelled,
    right: Spelled,
): Spelled {
    const awaitNode = left.awaitNode ?? right.awaitNode;
    const leftCpp =
        operator === "&&"
            ? asOperand(left, CPP_PRECEDENCE.logicalAnd)
            : precedenceOf(left) === CPP_PRECEDENCE.logicalOr
              ? left.cpp
              : asOperand(left, CPP_PRECEDENCE.equality);
    const rightCpp = asOperand(right, CPP_PRECEDENCE.equality);
    return {
        cpp: `${leftCpp} ${operator} ${rightCpp}`,
        held: "boolean",
        precedence:
            operator === "&&"
                ? CPP_PRECEDENCE.logicalAnd
                : CPP_PRECEDENCE.logicalOr,
        ...(awaitNode ? { awaitNode } : {}),
    };
}

/**
 * An expression's truthiness as a test: `&&`, `||` and `!` of
 * tests, short-circuiting as they do, with no value between.
 */
export function test(
    this: ProgramEmitter,
    expression: IrExpression,
    scope: Scope,
): Spelled {
    const read = unview(expression);
    if (
        read.kind === "logical" &&
        (read.operator === "&&" || read.operator === "||")
    )
        return combineLogicalTest(
            read.operator,
            this.test(read.left, scope),
            this.test(read.right, scope),
        );
    if (read.kind === "unary" && read.operator === "!")
        return this.negateTest(this.test(read.operand, scope));
    return this.truthy(this.spell(expression, scope, true));
}

export function truthy(this: ProgramEmitter, operand: Spelled): Spelled {
    if (operand.held === "boolean") return operand;
    if (operand.held === "json")
        return {
            cpp: `${asOperand(operand, CPP_PRECEDENCE.postfix)}.truthy()`,
            held: "boolean",
            precedence: CPP_PRECEDENCE.postfix,
        };
    if (variantOf(operand.held))
        return {
            cpp: `bbl::ir::variant_truthy(${operand.cpp})`,
            held: "boolean",
        };
    const optional = optionalOf(operand.held);
    if (optional)
        return {
            cpp:
                unboxedTypes.has(optional.value) ||
                structOf(optional.value) !== undefined ||
                optionalOf(optional.value)
                    ? `bbl::ir::truthy_optional(${operand.cpp})`
                    : handleOf(optional.value) !== undefined
                      ? `bbl::ir::truthy_optional_engine(${operand.cpp})`
                      : `${asOperand(operand, CPP_PRECEDENCE.postfix)}.has_value()`,
            held: "boolean",
        };
    // A struct reference is truthy unless absent; an array always is.
    if (structOf(operand.held) !== undefined)
        return {
            cpp: `static_cast<bool>(${operand.cpp})`,
            held: "boolean",
        };
    if (
        containerOf(operand.held) ||
        closureOf(operand.held) !== undefined ||
        functionRefOf(operand.held) !== undefined ||
        promiseOf(operand.held) !== undefined
    )
        return {
            cpp: `(static_cast<void>(${operand.cpp}), true)`,
            held: "boolean",
        };
    // An engine object is truthy, unless its handle names none (`truthy_engine`).
    if (handleOf(operand.held))
        return {
            cpp: `bbl::ir::truthy_engine(${operand.cpp})`,
            held: "boolean",
        };
    return {
        cpp: `bbl::ir::truthy(${operand.borrowed ?? operand.cpp})`,
        held: "boolean",
    };
}

/**
 * A boxed value read once (`SpelledField.orAbsent`): `absent` where it
 * is nullish (the pin's `??`), else `present` of its lanes, the value
 * as a number or its `keys`' ToNumber.
 */
export function orAbsent(
    this: ProgramEmitter,
    boxed: string,
    present: (lanes: readonly string[], value: string) => string,
    absent: string,
    keys?: readonly string[],
): string {
    const value = this.temporary();
    const lanes = keys
        ? keys.map(
              (key) =>
                  `bbl::ir::to_number(bbl::ir::get(${value}, ${stringLiteral(key)}, ${this.cache("PropertyCache")}))`,
          )
        : [`bbl::ir::to_number(${value})`];
    return `[&](const bbl::ir::Value& ${value}) { return bbl::ir::is_nullish(${value}) ? ${absent} : ${present(lanes, value)}; }(${boxed})`;
}

/**
 * Whether the value is null, undefined or either; an unboxed value is
 * neither, still evaluated. `type`: the operand's checked type.
 */
export function nullish(
    this: ProgramEmitter,
    operand: Spelled,
    which: "null" | "undefined" | "nullish",
    type?: ts.Type,
): Spelled {
    if (operand.isAbsent)
        return { cpp: operand.isAbsent(which), held: "boolean" };
    const variant = variantOf(operand.held);
    if (variant) {
        const hasNull = variant.absent === "null" || variant.absent === "both";
        const hasUndef =
            variant.absent === "undefined" || variant.absent === "both";
        if (which === "null")
            return {
                cpp: hasNull
                    ? `std::holds_alternative<bbl::ir::Null>(${operand.cpp})`
                    : `(static_cast<void>(${operand.cpp}), false)`,
                held: "boolean",
            };
        if (which === "undefined")
            return {
                cpp: hasUndef
                    ? `std::holds_alternative<bbl::ir::Undefined>(${operand.cpp})`
                    : `(static_cast<void>(${operand.cpp}), false)`,
                held: "boolean",
            };
        if (hasNull && hasUndef) {
            return {
                cpp: readOften(
                    operand.cpp,
                    this.temporary(),
                    (v) =>
                        `std::holds_alternative<bbl::ir::Null>(${v}) || std::holds_alternative<bbl::ir::Undefined>(${v})`,
                ),
                held: "boolean",
            };
        }
        if (hasNull)
            return {
                cpp: `std::holds_alternative<bbl::ir::Null>(${operand.cpp})`,
                held: "boolean",
            };
        if (hasUndef)
            return {
                cpp: `std::holds_alternative<bbl::ir::Undefined>(${operand.cpp})`,
                held: "boolean",
            };
        return {
            cpp: `(static_cast<void>(${operand.cpp}), false)`,
            held: "boolean",
        };
    }
    // A struct reference to none is the one absent value its checked
    // type admits, else its struct's.
    const struct = structOf(operand.held);
    if (
        struct !== undefined &&
        (which === "nullish" ||
            which === structAbsent(type) ||
            (structAbsent(type) === undefined &&
                which === this.nativeStruct(struct).absent))
    )
        return {
            cpp: `!${asOperand(operand, CPP_PRECEDENCE.unary)}`,
            held: "boolean",
            precedence: CPP_PRECEDENCE.unary,
        };
    // A value that may be absent is absent as the one it stands for; a
    // struct reference that may be absent carries its own inner absent kind.
    const optional = optionalOf(operand.held);
    const optionalStruct = optional ? structOf(optional.value) : undefined;
    const innerStructAbsent =
        optionalStruct !== undefined
            ? this.nativeStruct(optionalStruct).absent
            : "none";
    const innerOpt = optional ? optionalOf(optional.value) : undefined;
    const inner =
        optional &&
        (optionalStruct !== undefined && innerStructAbsent !== "none"
            ? ("struct" as const)
            : innerOpt
              ? ("optional" as const)
              : undefined);
    if (optional && inner) {
        const innerAbsent =
            inner === "struct" ? innerStructAbsent : innerOpt!.absent;
        const test = (value: string): string => {
            const innerNone =
                inner === "struct" ? `!*${value}` : `!${value}->has_value()`;
            return which === "nullish"
                ? `!${value}.has_value() || ${innerNone}`
                : which === optional.absent
                  ? `!${value}.has_value()`
                  : which === innerAbsent
                    ? `${value}.has_value() && ${innerNone}`
                    : "false";
        };
        return {
            cpp: readOften(operand.cpp, this.temporary(), test),
            held: "boolean",
        };
    }
    // A handle read from a slot that may be empty, where its type says not.
    if (
        operand.emptySlot &&
        (which === "nullish" || which === operand.emptySlot)
    )
        return {
            cpp: `!bbl::ir::truthy_engine(${operand.cpp})`,
            held: "boolean",
            precedence: CPP_PRECEDENCE.unary,
        };
    // A handle whose sentinel is null, in a place that says no more, or
    // present in one that may be absent another way.
    if (holdsNull(optional?.value ?? operand.held)) {
        if (!optional)
            return which === "undefined"
                ? {
                      cpp: `(static_cast<void>(${operand.cpp}), false)`,
                      held: "boolean",
                  }
                : {
                      cpp: `!bbl::ir::truthy_engine(${operand.cpp})`,
                      held: "boolean",
                      precedence: CPP_PRECEDENCE.unary,
                  };
        if (which === "nullish" || optional.absent === "null")
            return which === "undefined"
                ? {
                      cpp: `(static_cast<void>(${operand.cpp}), false)`,
                      held: "boolean",
                  }
                : {
                      cpp: `!bbl::ir::truthy_optional_engine(${operand.cpp})`,
                      held: "boolean",
                      precedence: CPP_PRECEDENCE.unary,
                  };
        if (which === "null") {
            return {
                cpp: readOften(
                    operand.cpp,
                    this.temporary(),
                    (value) =>
                        `${value}.has_value() && !bbl::ir::truthy_engine(*${value})`,
                ),
                held: "boolean",
            };
        }
    }
    if (optional && (which === "nullish" || which === optional.absent))
        return {
            cpp: `!${asOperand(operand, CPP_PRECEDENCE.postfix)}.has_value()`,
            held: "boolean",
            precedence: CPP_PRECEDENCE.unary,
        };
    if (operand.held === "json")
        return {
            cpp:
                which === "nullish"
                    ? readOften(
                          operand.cpp,
                          this.temporary(),
                          (v) => `${v}.is_null() || ${v}.is_undefined()`,
                      )
                    : `${asOperand(operand, CPP_PRECEDENCE.postfix)}.${which === "null" ? "is_null" : "is_undefined"}()`,
            held: "boolean",
        };
    if (operand.held !== "value")
        return {
            cpp: `(static_cast<void>(${operand.cpp}), false)`,
            held: "boolean",
        };
    return {
        cpp:
            which === "nullish"
                ? `bbl::ir::is_nullish(${operand.cpp})`
                : `${asOperand(operand, CPP_PRECEDENCE.postfix)}.is<bbl::js::${which === "null" ? "Null" : "Undefined"}>()`,
        held: "boolean",
    };
}

// ── operators ─────────────────────────────────────────────────────

export function unary(
    this: ProgramEmitter,
    operator: IrUnaryOperator,
    operand: Operand,
    node: ts.Node,
): Spelled {
    switch (operator) {
        case "-":
            if (operand.held === "bigint")
                return { cpp: `(-${operand.cpp})`, held: "bigint" };
            return {
                cpp: `(-${this.numeric(operand, node)})`,
                held: "number",
            };
        case "+":
            return { cpp: this.numeric(operand, node), held: "number" };
        case "!":
            return this.negateTest(this.truthy(operand));
        case "~":
            return {
                cpp: `static_cast<double>(${jsBitwiseNotCall(this.numeric(operand, node))})`,
                held: "number",
            };
        case "typeof": {
            if (operand.held === "value" || operand.exact)
                return {
                    cpp: `bbl::ir::type_of(${this.converted(operand, "value", node)})`,
                    held: "string",
                };
            if (operand.held === "json")
                return {
                    cpp: `${asOperand(operand, CPP_PRECEDENCE.postfix)}.type_of()`,
                    held: "string",
                };
            if (variantOf(operand.held))
                return {
                    cpp: `bbl::ir::variant_type_of(${operand.cpp})`,
                    held: "string",
                };
            // A native value's type is its kind's; a reference to none's,
            // an optional none's, its absent value's.
            const present = (kind: Held): string =>
                kind === "void"
                    ? "undefined"
                    : kind === "number" ||
                        kind === "string" ||
                        kind === "boolean" ||
                        kind === "bigint"
                      ? kind
                      : closureOf(kind) !== undefined ||
                          functionRefOf(kind) !== undefined
                        ? "function"
                        : "object";
            const absentType = (absent: "null" | "undefined"): string =>
                absent === "null" ? "object" : "undefined";
            const optional = optionalOf(operand.held);
            const struct = structOf(operand.held);
            const either = (test: string, one: string, other: string): string =>
                `std::string(${test} ? "${one}" : "${other}")`;
            return {
                cpp: optional
                    ? either(
                          `${asOperand(operand, CPP_PRECEDENCE.postfix)}.has_value()`,
                          present(optional.value),
                          absentType(optional.absent),
                      )
                    : struct !== undefined &&
                        this.nativeStruct(struct).absent !== "null"
                      ? either(operand.cpp, "object", "undefined")
                      : `(static_cast<void>(${operand.cpp}), std::string("${present(operand.held)}"))`,
                held: "string",
            };
        }
        case "void":
            return {
                cpp: `(static_cast<void>(${operand.cpp}), bbl::ir::Value())`,
                held: "value",
            };
    }
}

/** A binary operator's operands: two values asserted present (`a! === b!`) compare as they are held. */
export function binaryOperands(
    this: ProgramEmitter,
    expression: IrExpression & { kind: "binary" },
    scope: Scope,
): readonly [Operand, Operand] {
    const { left, right } = expression;
    const comparedToNone = (other: IrExpression): boolean => {
        const constant = constantOf(other);
        return (
            EQUALITY_OPERATORS.has(expression.operator) &&
            constant !== undefined &&
            (constant.value === null || constant.value === undefined)
        );
    };
    return EQUALITY_OPERATORS.has(expression.operator) &&
        assertedPresent(left) &&
        assertedPresent(right)
        ? [this.unconverted(left, scope), this.unconverted(right, scope)]
        : [
              this.operand(left, scope, comparedToNone(right)),
              this.operand(right, scope, comparedToNone(left)),
          ];
}

/** A binary operator; `source` is its IR node where its operands are one's (a constant exponent, a null test). */
export function binary(
    this: ProgramEmitter,
    operator: IrBinaryOperator,
    left: Operand,
    right: Operand,
    node: ts.Node,
    source: (IrExpression & { kind: "binary" }) | undefined,
): Spelled {
    if (left.exact || right.exact)
        return this.binary(
            operator,
            exactOperand(left),
            exactOperand(right),
            node,
            source,
        );
    const kinds = [left.held, right.held];
    const both = (kind: Held): boolean =>
        kinds.every((value) => heldEquals(value, kind));
    const combine = (
        result: Held,
        spell: (l: string, r: string) => string,
    ): Spelled =>
        this.sequenced([left, right], ([l, r]) => ({
            cpp: spell(l!, r!),
            held: result,
        }));
    const boxedBoth = (
        result: Held,
        helper: (l: string, r: string) => string,
    ): Spelled =>
        combine(result, (l, r) =>
            helper(
                this.boxed({ cpp: l, held: left.held }, node),
                this.boxed({ cpp: r, held: right.held }, node),
            ),
        );
    const number = (value: string, kind: Held): string =>
        this.numeric({ cpp: value, held: kind }, node);
    const isNumericOrOptUndef = (kind: Held): boolean => {
        if (kind === "number") return true;
        const opt = optionalOf(kind);
        return opt?.absent === "undefined" && opt.value === "number";
    };
    switch (operator) {
        case "+": {
            if (both("number"))
                return combine("number", (l, r) => `(${l} + ${r})`);
            if (kinds.every(isNumericOrOptUndef))
                return combine(
                    "number",
                    (l, r) =>
                        `(${number(l, left.held)} + ${number(r, right.held)})`,
                );
            if (both("bigint"))
                return combine("bigint", (l, r) => `(${l} + ${r})`);
            const unboxed = !kinds.includes("value") && !kinds.includes("void");
            if (kinds.includes("string") && unboxed) {
                // A concatenation's operands join the one it is in, read
                // where they are (not taken first by a temporary).
                // A string constant joins as a view, copying nothing first.
                const partsOf = (
                    operand: Operand,
                    cpp: string,
                    side: IrExpression | undefined,
                ): string[] => {
                    if (operand.parts && cpp === operand.cpp)
                        return [...operand.parts];
                    const constant = side && constantOf(side);
                    return [
                        typeof constant?.value === "string"
                            ? stringViewLiteral(constant.value)
                            : this.concatPart(cpp, operand.held, node),
                    ];
                };
                return this.sequenced([left, right], ([l, r]) => {
                    const parts = [
                        ...partsOf(left, l!, source?.left),
                        ...partsOf(right, r!, source?.right),
                    ];
                    return {
                        cpp: jsConcat(parts),
                        held: "string",
                        parts,
                    };
                });
            }
            return boxedBoth("value", (l, r) => `bbl::ir::add(${l}, ${r})`);
        }
        case "-":
        case "*":
        case "/":
        case "%":
        case "**": {
            const exponent = source && constantOf(source.right)?.value;
            const numbers = (l: string, r: string): string =>
                operator === "%"
                    ? pinnedRemainderCall(l, r)
                    : operator === "**"
                      ? exponentiationCall(
                            l,
                            r,
                            typeof exponent === "number" ? exponent : undefined,
                        )
                      : `(${l} ${operator} ${r})`;
            const bigints = (l: string, r: string): string =>
                operator === "**"
                    ? `bbl::js::BigInt::pow(${l}, ${r})`
                    : `(${l} ${operator} ${r})`;
            const admitsBigInt = (kind: Held): boolean => {
                const inner = optionalOf(kind)?.value ?? kind;
                return (
                    inner === "bigint" ||
                    (variantOf(inner)?.members.includes("bigint") ?? false)
                );
            };
            const guaranteedNonBigIntPrimitive = (kind: Held): boolean => {
                const inner = optionalOf(kind)?.value ?? kind;
                return (
                    inner === "number" ||
                    inner === "boolean" ||
                    inner === "string"
                );
            };
            if (both("bigint")) return combine("bigint", bigints);
            if (
                !kinds.some(admitsBigInt) &&
                (!kinds.includes("value") ||
                    kinds.some(guaranteedNonBigIntPrimitive))
            )
                return combine("number", (l, r) =>
                    numbers(number(l, left.held), number(r, right.held)),
                );
            return boxedBoth(
                "value",
                (l, r) =>
                    `bbl::ir::arithmetic(${l}, ${r}, [](double a, double b) { return ${numbers("a", "b")}; }, [](const bbl::js::BigInt& a, const bbl::js::BigInt& b) { return ${bigints("a", "b")}; })`,
            );
        }
        case "<<":
        case ">>":
        case ">>>":
        case "&":
        case "|":
        case "^":
            if (kinds.includes("bigint"))
                return refuse(
                    node,
                    "A BigInt bitwise operator is not spelled yet.",
                );
            return combine(
                "number",
                (l, r) =>
                    `static_cast<double>(${jsBitwiseCall(bitwiseKinds.get(operator)!, number(l, left.held), number(r, right.held))!})`,
            );
        case "<":
        case "<=":
        case ">":
        case ">=":
            if (both("number") || both("bigint"))
                return this.sequenced([left, right], ([l, r]) => ({
                    cpp: `${asOperand(l === left.cpp ? left : { cpp: l! }, CPP_PRECEDENCE.postfix)} ${operator} ${asOperand(r === right.cpp ? right : { cpp: r! }, CPP_PRECEDENCE.postfix)}`,
                    held: "boolean",
                    precedence: CPP_PRECEDENCE.relational,
                }));
            if (kinds.every(isNumericOrOptUndef))
                return combine(
                    "boolean",
                    (l, r) =>
                        `(${number(l, left.held)} ${operator} ${number(r, right.held)})`,
                );
            if (both("string")) {
                // a > b is b < a; a <= b is !(b < a).
                const swap = operator === ">" || operator === "<=";
                const negate = operator === "<=" || operator === ">=";
                return this.sequenced([left, right], ([l, r]) => ({
                    cpp: `${negate ? "!" : ""}bbl::ir::string_less(${swap ? r : l}, ${swap ? l : r})`,
                    held: "boolean",
                    ...(negate ? { precedence: CPP_PRECEDENCE.unary } : {}),
                }));
            }
            return boxedBoth(
                "boolean",
                (l, r) =>
                    `bbl::ir::${relationalHelpers.get(operator)!}(${l}, ${r})`,
            );
        case "===":
        case "!==":
        case "==":
        case "!=": {
            const negate = operator.startsWith("!");
            const strict = operator.length === 3;
            const absentTest = (
                constant: IrExpression | undefined,
                other: Operand,
                otherType: ts.Type | undefined,
            ): Spelled | undefined => {
                const value = constant && constantOf(constant);
                if (
                    !value ||
                    (value.value !== null && value.value !== undefined)
                )
                    return undefined;
                return this.nullish(
                    other,
                    strict
                        ? value.value === null
                            ? "null"
                            : "undefined"
                        : "nullish",
                    otherType,
                );
            };
            const test =
                absentTest(source?.right, left, source?.left.type) ??
                absentTest(source?.left, right, source?.right.type) ??
                (strict ||
                (both(left.held) &&
                    left.held !== "value" &&
                    left.held !== "json")
                    ? this.strictEquality(left, right, node)
                    : left.held === "json" || right.held === "json"
                      ? this.sequenced([left, right], ([a, b]) => ({
                            cpp: `bbl::ir::json_loose_equals(${this.convert(a!, left.held, "json", node)}, ${this.convert(b!, right.held, "json", node)})`,
                            held: "boolean",
                        }))
                      : boxedBoth(
                            "boolean",
                            (l, r) => `bbl::ir::loose_equals(${l}, ${r})`,
                        ));
            return negate ? this.negateTest(test) : test;
        }
        case "in": {
            if (this.unwrapNativeHeld(right.held) === "json") {
                const obj = this.presentNative(right, node);
                const key = this.temporary();
                return {
                    cpp: this.immediate(
                        "bool",
                        {
                            run: `const std::string ${key} = ${this.stringOf(left, node)};`,
                            value: `${obj.cpp}.has_property(${key})`,
                        },
                        left.awaitNode ?? right.awaitNode,
                    ),
                    held: "boolean",
                };
            }
            // A native dictionary's own keys and inherited members.
            if (dictionaryOf(this.unwrapNativeHeld(right.held))) {
                const dict = this.presentNative(right, node);
                const key = this.temporary();
                return {
                    cpp: this.immediate(
                        "bool",
                        {
                            run: `const std::string ${key} = ${this.convertSpelled(left, "string", node)};`,
                            value: `bbl::ir::record_has(${dict.cpp}, ${key})`,
                        },
                        left.awaitNode ?? right.awaitNode,
                    ),
                    held: "boolean",
                };
            }
            const keyConst = source
                ? constantOf(source.left)?.value
                : undefined;
            if (typeof keyConst === "string") {
                const rightVariant = variantOf(right.held);
                if (rightVariant) {
                    const branches = rightVariant.members.map((m) => {
                        const sid = structOf(m);
                        const cppType = this.heldType(m);
                        const has =
                            sid !== undefined
                                ? this.structHasKey(sid, "item", keyConst)
                                : "false";
                        return `if constexpr (std::is_same_v<U, ${cppType}>) return ${has};`;
                    });
                    return {
                        cpp: `(static_cast<void>(${left.cpp}), std::visit([](const auto& item) -> bool { using U = std::decay_t<decltype(item)>; ${branches.join(" else ")} else return false; }, ${right.cpp}))`,
                        held: "boolean",
                    };
                }
                const rightStruct = structOf(this.unwrapNativeHeld(right.held));
                if (rightStruct !== undefined) {
                    const present = this.presentNative(right, node);
                    const stored = namesStorage(present.cpp);
                    const object = stored ? present.cpp : this.temporary();
                    const has = this.structHasKey(
                        rightStruct,
                        object,
                        keyConst,
                    );
                    return {
                        cpp: ["true", "false"].includes(has)
                            ? `(static_cast<void>(${left.cpp}), static_cast<void>(${right.cpp}), ${has})`
                            : stored
                              ? `(${has})`
                              : this.immediate(
                                    "bool",
                                    {
                                        run: `const auto ${object} = ${present.cpp};`,
                                        value: has,
                                    },
                                    right.awaitNode,
                                ),
                        held: "boolean",
                    };
                }
            }
            const handle = handleOf(right.held);
            const key = source && generationValue(source.left);
            // A scene node's key the engine answers, the key a
            // constant generation knows.
            if (answersSceneNodeIn(handle, key))
                return {
                    cpp: `bbl::ir::scene_node_in(bbl::SceneNodeHandle(${right.cpp}), ${stringLiteral(key)})`,
                    held: "boolean",
                };
            // A key the engine answers of an engine object, one held
            // dynamically unboxed checked as the one its type names.
            const tested =
                handle ?? (source && this.engineTypeOf(source.right, true));
            const answered =
                tested && source && typeof key === "string"
                    ? this.engine(node).inTest(
                          {
                              cpp: this.convertSpelled(
                                  right,
                                  heldHandle(tested),
                                  node,
                              ),
                              expression: source.right,
                              handle: tested,
                          },
                          key,
                      )
                    : undefined;
            if (answered) return { cpp: answered, held: "boolean" };
            if (handle)
                return refuse(
                    node,
                    `An \`in\` test of an engine object (${formatHeld(right.held)}) is not spelled: its properties are the engine's.`,
                );
            if (source)
                this.dynamicReceiver(source.right, "An `in` test", node);
            return boxedBoth(
                "boolean",
                (l, r) => `bbl::ir::has_property(${r}, ${l})`,
            );
        }
        case "instanceof":
            return this.instanceOf(left, source?.right, node, undefined);
    }
}

/** The absent value an optional or a struct reference stands for when it holds none. */
export function heldAbsence(
    this: ProgramEmitter,
    held: Held,
): "null" | "undefined" | undefined {
    const struct = structOf(held);
    const absent =
        optionalOf(held)?.absent ??
        (struct === undefined ? undefined : this.nativeStruct(struct).absent);
    return absent === "null" || absent === "undefined" ? absent : undefined;
}

/**
 * The absent values a representation stands for, from the outside in, and
 * the kind it holds past them; `spell` tests each on a named value.
 */
export function absenceLayers(
    this: ProgramEmitter,
    held: Held,
): {
    readonly value: Held;
    readonly spell: (name: string) => {
        readonly name: string;
        readonly value: string;
        readonly present: string;
        readonly absences: readonly {
            readonly absent: "null" | "undefined";
            readonly test: string;
        }[];
    };
} {
    const absents: ("null" | "undefined")[] = [];
    let value = held;
    for (let layer = optionalOf(value); layer; layer = optionalOf(value)) {
        absents.push(layer.absent);
        value = layer.value;
    }
    // A struct reference holds its own absent value.
    const reference = this.heldAbsence(value);
    return {
        value,
        spell: (name) => {
            const reached = absents.map(
                (_, depth) => `${"*".repeat(depth)}${name}`,
            );
            const tests = reached.map((each) => `(${each}).has_value()`);
            const inner = `(${"*".repeat(absents.length)}${name})`;
            const all = reference ? [...tests, `!!${inner}`] : tests;
            return {
                name,
                value: inner,
                present: all.join(" && "),
                absences: [...absents, ...(reference ? [reference] : [])].map(
                    (absent, depth) => ({
                        absent,
                        test: [...all.slice(0, depth), `!${all[depth]!}`].join(
                            " && ",
                        ),
                    }),
                ),
            };
        },
    };
}

/** A native array's read whose undefined and null compare apart (`Spelled.exact`), any other operand as it is. */
const exactOperand = (operand: Operand): Operand => {
    const { node, effects, onlyThrows, constant, exact } = operand;
    return exact
        ? {
              ...exact(),
              node,
              effects,
              constant,
              ...(onlyThrows ? { onlyThrows } : {}),
          }
        : operand;
};

/** `===`: values compared unboxed where both are, else as dynamic values. */
export function strictEquality(
    this: ProgramEmitter,
    left: Operand,
    right: Operand,
    node: ts.Node,
): Spelled {
    const operand = (
        cpp: string,
        source: Operand,
        minimum: CppPrecedence,
    ): string => asOperand(cpp === source.cpp ? source : { cpp }, minimum);
    const boxedOperand = (cpp: string, source: Operand): string =>
        this.boxed(
            {
                cpp,
                held: source.held,
                ...(cpp === source.cpp && source.absent !== undefined
                    ? { absent: source.absent }
                    : {}),
            },
            node,
        );
    const compare = (spell: (a: string, b: string) => Spelled): Spelled =>
        this.sequenced([left, right], ([a, b]) => spell(a!, b!));
    const stringLiteralView = (cpp: string): string | undefined => {
        const match = /^std::string\(("(?:[^"\\]|\\.)*")\)$/.exec(cpp);
        return match ? `std::string_view(${match[1]})` : undefined;
    };
    /** A string operand's literal as a `std::string_view`, any other as spelled. */
    const viewed = (cpp: string, side: Spelled): string =>
        side.held === "string" ? (stringLiteralView(cpp) ?? cpp) : cpp;
    const equals = (a: string, b: string): Spelled => {
        const leftIsStr =
            left.held === "string" || optionalOf(left.held)?.value === "string";
        const rightIsStr =
            right.held === "string" ||
            optionalOf(right.held)?.value === "string";
        const aView =
            left.held === "string" && rightIsStr
                ? stringLiteralView(a)
                : undefined;
        const bView =
            right.held === "string" && leftIsStr
                ? stringLiteralView(b)
                : undefined;
        const lhs = aView ?? operand(a, left, CPP_PRECEDENCE.postfix);
        const rhs = bView ?? operand(b, right, CPP_PRECEDENCE.postfix);
        return {
            cpp: `${lhs} == ${rhs}`,
            held: "boolean",
            precedence: CPP_PRECEDENCE.equality,
        };
    };
    if (left.held === "json" || right.held === "json")
        return compare((a, b) => {
            if (left.held === "json" && right.held === "json")
                return {
                    cpp: `${operand(a, left, CPP_PRECEDENCE.postfix)}.strict_equals(${b})`,
                    held: "boolean",
                };
            const jsonSide = left.held === "json" ? a : b;
            const jsonOp = left.held === "json" ? left : right;
            const otherSide = left.held === "json" ? b : a;
            const otherHeld = left.held === "json" ? right.held : left.held;
            const jExpr = operand(jsonSide, jsonOp, CPP_PRECEDENCE.postfix);
            if (otherHeld === "number")
                return {
                    cpp: `${jExpr}.strict_equals(${otherSide})`,
                    held: "boolean",
                };
            if (otherHeld === "string")
                return {
                    cpp: `${jExpr}.strict_equals(${stringLiteralView(otherSide) ?? otherSide})`,
                    held: "boolean",
                };
            if (otherHeld === "boolean")
                return {
                    cpp: `${jExpr}.strict_equals(${otherSide})`,
                    held: "boolean",
                };
            return {
                cpp: `bbl::ir::strict_equals(${boxedOperand(a, left)}, ${boxedOperand(b, right)})`,
                held: "boolean",
            };
        });
    const leftVariant = variantOf(left.held);
    const rightVariant = variantOf(right.held);
    if (leftVariant || rightVariant) {
        if (leftVariant && rightVariant && heldEquals(left.held, right.held))
            return compare((a, b) => ({
                cpp: `bbl::ir::variant_strict_equals(${a}, ${b})`,
                held: "boolean",
            }));
        const variant = leftVariant ?? rightVariant!;
        const other = leftVariant ? right : left;
        const optional = optionalOf(other.held);
        const value = optional?.value ?? other.held;
        const member = variant.members.some((each) => heldEquals(each, value));
        const absent = this.heldAbsence(other.held);
        const shared =
            absent !== undefined &&
            (variant.absent === absent || variant.absent === "both");
        if (
            !(leftVariant && rightVariant) &&
            other.held !== "value" &&
            (member || handleOf(value) === undefined) &&
            (optional !== undefined || !shared)
        )
            return compare((a, b) => {
                const [among, single] = leftVariant ? [a, b] : [b, a];
                if (!optional)
                    return {
                        cpp: member
                            ? `bbl::ir::variant_equals_member<${this.heldType(value)}>(${among}, ${viewed(single, other)})`
                            : `(static_cast<void>(${a}), static_cast<void>(${b}), false)`,
                        held: "boolean",
                    };
                const [lhs, rhs] = [this.temporary(), this.temporary()];
                const [held, one] = leftVariant ? [lhs, rhs] : [rhs, lhs];
                const equal = member
                    ? `bbl::ir::variant_equals_member<${this.heldType(value)}>(${held}, *${one})`
                    : "false";
                const none = shared
                    ? `std::holds_alternative<bbl::ir::${absent === "null" ? "Null" : "Undefined"}>(${held})`
                    : "false";
                return {
                    cpp: `[&]() -> bool { [[maybe_unused]] const auto& ${lhs} = ${a}; [[maybe_unused]] const auto& ${rhs} = ${b}; return ${one}.has_value() ? ${equal} : ${none}; }()`,
                    held: "boolean",
                };
            });
        return compare((a, b) => ({
            cpp: `bbl::ir::strict_equals(${boxedOperand(a, left)}, ${boxedOperand(b, right)})`,
            held: "boolean",
        }));
    }
    const leftOptional = optionalOf(left.held);
    const rightOptional = optionalOf(right.held);
    const leftLayers = this.absenceLayers(left.held);
    const rightLayers = this.absenceLayers(right.held);
    const sameValue = heldEquals(leftLayers.value, rightLayers.value);
    // One kind behind absences of its own on each side (`T | null |
    // undefined` against `T | undefined`): both present and the same, or
    // both the same absent value. Arrays are the same where their
    // elements are.
    const layered = (): Spelled =>
        compare((a, b) => {
            const lhs = leftLayers.spell(this.temporary());
            const rhs = rightLayers.spell(this.temporary());
            const same = elementsOf(leftLayers.value)
                ? `${lhs.value}.retained_storage() == ${rhs.value}.retained_storage()`
                : `${lhs.value} == ${rhs.value}`;
            const absences = lhs.absences.flatMap((one) =>
                rhs.absences
                    .filter((other) => other.absent === one.absent)
                    .map((other) => `(${one.test} && ${other.test})`),
            );
            return {
                cpp: `[&]() -> bool { const auto& ${lhs.name} = ${a}; const auto& ${rhs.name} = ${b}; return ${[`(${[lhs.present, rhs.present, same].filter(Boolean).join(" && ")})`, ...absences].join(" || ")}; }()`,
                held: "boolean",
            };
        });
    if (sameValue && elementsOf(leftLayers.value))
        return leftOptional || rightOptional
            ? layered()
            : compare((a, b) => ({
                  cpp: `${operand(a, left, CPP_PRECEDENCE.postfix)}.retained_storage() == ${operand(b, right, CPP_PRECEDENCE.postfix)}.retained_storage()`,
                  held: "boolean",
                  precedence: CPP_PRECEDENCE.equality,
              }));
    if (heldEquals(left.held, right.held)) return compare(equals);
    // Handles whose sentinel is null, one of which may be absent another
    // way: through their boxes, which tell each absence.
    if (sameValue && holdsNull(leftLayers.value))
        return compare((a, b) => ({
            cpp: `${boxedOperand(a, left)} == ${boxedOperand(b, right)}`,
            held: "boolean",
            precedence: CPP_PRECEDENCE.equality,
        }));
    // A primitive that may be absent against its value's kind: present
    // and equal; against one standing for the other absent value: boxed.
    if (
        (leftOptional && heldEquals(leftOptional.value, right.held)) ||
        (rightOptional && heldEquals(rightOptional.value, left.held))
    )
        return compare(equals);
    if (sameValue) return layered();
    // A scene node and a handle it unites (present or optional): compare
    // through boxed engine objects so matching handles and shared absence match.
    if (
        isSceneNodeBridge(
            handleOf(leftOptional?.value ?? left.held),
            handleOf(rightOptional?.value ?? right.held),
        )
    )
        return compare((a, b) => ({
            cpp: `${boxedOperand(a, left)} == ${boxedOperand(b, right)}`,
            held: "boolean",
            precedence: CPP_PRECEDENCE.equality,
        }));
    const compareEager = (spell: (a: string, b: string) => Spelled): Spelled =>
        this.sequenced(
            [left, right],
            ([a, b]) => spell(a!, b!),
            right.effects ? new Set([0, 1]) : undefined,
        );
    // Values of disjoint types that may be absent alike (`null === null`
    // or `undefined === undefined`): equal iff both are absent.
    const leftAbsence = this.heldAbsence(left.held);
    if (
        leftAbsence !== undefined &&
        leftAbsence === this.heldAbsence(right.held)
    ) {
        const isNone = (cpp: string, side: Operand): string =>
            optionalOf(side.held)
                ? `!${operand(cpp, side, CPP_PRECEDENCE.postfix)}.has_value()`
                : `!${operand(cpp, side, CPP_PRECEDENCE.unary)}`;
        return compareEager((a, b) => ({
            cpp: `${isNone(a, left)} && ${isNone(b, right)}`,
            held: "boolean",
            precedence: CPP_PRECEDENCE.logicalAnd,
        }));
    }
    if (left.held !== "value" && right.held !== "value")
        return compare((a, b) => ({
            cpp: `(static_cast<void>(${a}), static_cast<void>(${b}), false)`,
            held: "boolean",
        }));
    // A dynamic value against a boolean, a number or a string: its
    // alternative compared, boxing neither.
    const primitive = (held: Held) =>
        held === "boolean" || held === "number" || held === "string";
    if (primitive(left.held) || primitive(right.held))
        return compare((a, b) => ({
            cpp:
                left.held === "value"
                    ? `bbl::ir::strict_equals(${a}, ${viewed(b, right)})`
                    : `bbl::ir::strict_equals(${b}, ${viewed(a, left)})`,
            held: "boolean",
        }));
    return compare((a, b) => ({
        cpp: `${boxedOperand(a, left)} == ${boxedOperand(b, right)}`,
        held: "boolean",
        precedence: CPP_PRECEDENCE.equality,
    }));
}

/** `value instanceof C` for a class of the program: the object's class chain. */
export function instanceOf(
    this: ProgramEmitter,
    left: Operand,
    right: IrExpression | undefined,
    node: ts.Node,
    scope: Scope | undefined,
): Spelled {
    const value = this.boxed(left, node);
    if (right?.kind === "global") {
        const test = IR_GLOBAL_CLASSES.get(right.name);
        if (test) return { cpp: test(value), held: "boolean" };
        // A node or element interface: the native target the value
        // names, an event's or a document element's (the reach reached
        // the DOM).
        const dom = domInstanceOfCpp(right.name, "(*target)");
        if (!dom)
            return refuse(node, `instanceof ${right.name} is not spelled yet.`);
        return {
            cpp: `[&](const std::optional<bbl::DomEventTargetValue>& target) { return target.has_value() && ${dom}; }(bbl::ir::dom_instance_target(${value}, ${this.intrinsicSpelling(node, scope).engine() ?? refuse(node, "An element interface's instanceof outside an engine program is not spelled.")}))`,
            held: "boolean",
        };
    }
    // The left operand is evaluated before resolving an absent constructor.
    if (right?.kind === "unbound" && scope)
        return {
            cpp: `(static_cast<void>(${value}), static_cast<void>(${this.expression(right, undefined, scope)}), false)`,
            held: "boolean",
        };
    if (right?.kind === "constant" && right.value === undefined)
        return {
            cpp: `(static_cast<void>(${value}), []() -> bool { throw bbl::js::NamedError("TypeError", "Right-hand side of instanceof is not an object"); }())`,
            held: "boolean",
        };
    const declarations = right?.type.getSymbol()?.getDeclarations() ?? [];
    const cls =
        right?.kind === "class"
            ? right.class
            : this.program.classes.find((candidate) =>
                  declarations.includes(candidate.declaration),
              );
    if (!cls)
        return refuse(
            node,
            "instanceof is spelled for the program's own classes, the library's error classes and Array only.",
        );
    return {
        cpp: `bbl::ir::instance_of(${value}, ${this.classTable(cls)})`,
        held: "boolean",
    };
}

/**
 * The falsy value `cpp`, held as an object that may be absent (`a` of
 * `a && b`), as `kind`: an object is truthy, so it is the absent value its
 * place stands for, as `kind` tells of a value held dynamically. Undefined
 * for a value whose falsy ones are not all absent.
 */
export function falsyObject(
    this: ProgramEmitter,
    cpp: string,
    held: Held,
    kind: Held,
    node: ts.Node,
): string | undefined {
    const absentAs = (absent: "null" | "undefined"): string =>
        this.convert(
            absent === "null" ? NULL_VALUE_CPP : UNDEFINED_VALUE_CPP,
            "value",
            kind,
            node,
            absent,
        );
    const struct = structOf(held);
    if (struct !== undefined) {
        const { absent } = this.nativeStruct(struct);
        const admitted =
            optionalOf(kind)?.absent ??
            (variantOf(kind)?.absent === "both"
                ? undefined
                : variantOf(kind)?.absent);
        const known =
            admitted === "null" || admitted === "undefined" ? admitted : absent;
        return absentAs(known === "none" ? "undefined" : known);
    }
    const optional = held === "value" ? optionalOf(kind) : optionalOf(held);
    if (!optional) return undefined;
    // A string or number is only falsy as one: a result that holds none
    // of its kind was proven never to be it.
    const nativeResult = optionalOf(kind)?.value ?? kind;
    if (
        held !== "value" &&
        !nativeHeld(optional.value) &&
        nativeHeld(nativeResult) &&
        !variantOf(nativeResult)?.members.some((each) =>
            heldEquals(each, optional.value),
        )
    )
        return absentAs(optional.absent);
    const { value, absent } = optional;
    if (
        held !== "value" &&
        (structOf(value) !== undefined || optionalOf(value))
    ) {
        const inner = this.falsyObject(`(*${cpp})`, value, kind, node);
        return inner && `(${cpp}.has_value() ? ${inner} : ${absentAs(absent)})`;
    }
    return nativeHeld(value) && !variantOf(value)
        ? absentAs(absent)
        : undefined;
}

/** `&&`, `||`, `??`: the left value where it decides, else the right one. */
export function logical(
    this: ProgramEmitter,
    operator: IrLogicalOperator,
    left: Spelled,
    right: Spelled,
    kind: Held,
    node: ts.Node,
    // A right operand that costs no more than testing for it, and reads nothing the left writes where it is a literal.
    rightCheap?: "literal" | "local",
): Spelled {
    // A truth value (storage's for one only a test reads): each operand's.
    if (kind === "boolean") {
        const awaitNode = left.awaitNode ?? right.awaitNode;
        if (operator !== "??") {
            const combined = combineLogicalTest(
                operator,
                this.truthy(left),
                this.truthy(right),
            );
            return awaitNode ? { ...combined, awaitNode } : combined;
        }
        const tested = (operand: Spelled): Spelled => ({
            ...this.truthy(operand),
            ...(operand.awaitNode ? { awaitNode: operand.awaitNode } : {}),
        });
        if (alwaysPresent(left)) return tested(left);
        right = tested(right);
    }
    // Statically nullish left operand (`undefined`, `null`, or a neverSet field):
    // for `??` and `||`, evaluate `left` for any side effects and take `right`;
    // for `&&`, `left` always short-circuits without evaluating `right`.
    if (left.absent !== undefined) {
        if (operator === "&&") {
            return {
                cpp: this.convertSpelled(left, kind, node),
                held: kind,
                ...(left.awaitNode ? { awaitNode: left.awaitNode } : {}),
            };
        }
        const rightCpp = this.convertSpelled(right, kind, node);
        const awaitNode = left.awaitNode ?? right.awaitNode;
        return {
            cpp:
                left.cpp === UNDEFINED_VALUE_CPP || left.cpp === NULL_VALUE_CPP
                    ? rightCpp
                    : `(static_cast<void>(${left.cpp}), ${rightCpp})`,
            held: kind,
            ...(awaitNode ? { awaitNode } : {}),
        };
    }
    // `value ?? rest` past a test that `value` is no function, where the
    // functions are all it ever holds: it is absent, and `rest` decides.
    const heldLeft = optionalOf(left.held)?.value ?? left.held;
    const resultKind = optionalOf(kind)?.value ?? kind;
    // `object && rest`: an object never absent is truthy, so `rest` decides.
    // (A struct reference may be none: an element read out of range.)
    if (
        operator === "&&"
            ? nativeHeld(left.held) && neverNullish(left.held)
            : this.isNativeCallable(heldLeft) &&
              nativeHeld(resultKind) &&
              !variantOf(resultKind) &&
              !this.isNativeCallable(resultKind)
    ) {
        const awaitNode = left.awaitNode ?? right.awaitNode;
        return {
            cpp: `(static_cast<void>(${left.cpp}), ${this.convertSpelled(right, kind, node)})`,
            held: kind,
            ...(awaitNode ? { awaitNode } : {}),
        };
    }
    // `nonNullable ?? fallback`: a statically non-nullish native/primitive
    // left operand always decides, skipping the lambda and dead nullish test.
    if (operator === "??" && alwaysPresent(left)) {
        return {
            cpp: this.convertSpelled(left, kind, node),
            held: kind,
            ...(left.awaitNode ? { awaitNode: left.awaitNode } : {}),
        };
    }
    // `opt ?? cheapDefault`: `std::optional::value_or` without a lambda.
    const optLeft = operator === "??" ? optionalOf(left.held) : undefined;
    if (
        optLeft &&
        rightCheap &&
        !left.awaitNode &&
        !right.awaitNode &&
        heldEquals(optLeft.value, kind) &&
        heldEquals(right.held, kind)
    ) {
        return {
            cpp: `${asOperand(left, CPP_PRECEDENCE.postfix)}.value_or(${right.cpp})`,
            held: kind,
        };
    }
    if (
        operator === "||" &&
        rightCheap === "literal" &&
        !left.awaitNode &&
        !namesStorage(left.cpp) &&
        [left.held, right.held, kind].every((held) => held === "number")
    )
        return {
            cpp: `bbl::js::number_or(${left.cpp}, ${right.cpp})`,
            held: kind,
        };
    // A left operand that names storage is read where it is tested, then
    // where it is kept: nothing runs between the two.
    const reread = !left.awaitNode && namesStorage(left.cpp);
    const name = reread ? left.cpp : this.temporary();
    const holder = rebound(left, name);
    const keep =
        operator === "&&"
            ? this.negateTest(this.truthy(holder)).cpp
            : operator === "||"
              ? this.truthy(holder).cpp
              : this.negateTest(this.nullish(holder, "nullish")).cpp;
    // The left value kept is neither null nor undefined, of an optional
    // of an optional both.
    let kept = holder;
    if (operator !== "&&")
        for (
            let optional = optionalOf(kept.held);
            optional;
            optional = optionalOf(kept.held)
        ) {
            kept = {
                ...rebound(kept, `(*${kept.cpp})`),
                held: optional.value,
            };
        }
    const leftKept =
        (operator === "&&"
            ? this.falsyObject(name, left.held, kind, node)
            : undefined) ??
        (operator === "??" && kind === "boolean"
            ? this.truthy(kept).cpp
            : this.converted(
                  {
                      ...kept,
                      ...(left.nothing ? { nothing: true } : {}),
                  },
                  kind,
                  node,
              ));
    const decided: InPlace = {
        test: keep,
        then: { value: leftKept },
        otherwise: { value: this.convertSpelled(right, kind, node) },
    };
    // A left operand that awaits (`(await p) ?? []`) is the lambda's
    // argument: it runs first, as it does inside, in the coroutine,
    // which cannot suspend inside the lambda.
    if (left.awaitNode)
        return {
            cpp: this.immediate(this.heldType(kind), decided, right.awaitNode, {
                type: "auto",
                name,
                argument: left.cpp,
            }),
            held: kind,
            awaitNode: left.awaitNode,
        };
    return {
        cpp: this.immediate(
            this.heldType(kind),
            reread
                ? decided
                : {
                      run: this.evaluatedOnce("auto", name, left.cpp, {
                          isConst: true,
                      }),
                      open: this.unchanging.has(left.cpp) || endsSilently(left),
                      ...decided,
                  },
            right.awaitNode,
        ),
        held: kind,
    };
}

export function template(
    this: ProgramEmitter,
    expression: IrExpression & { kind: "template" },
    scope: Scope,
): Spelled {
    // Nothing checks a value asserted present (`x!`): its absence is text.
    const operands = expression.values.map((value) => {
        const operand = exactOperand(
            assertedPresent(value)
                ? this.unconverted(value, scope)
                : this.operand(value, scope),
        );
        // Each is made a text before the next is evaluated.
        return convertsByCode(value, this.unwritten)
            ? {
                  ...operand,
                  cpp: this.concatPart(operand.cpp, operand.held, operand.node),
                  held: "string" as const,
                  effects: true,
                  onlyThrows: false,
                  constant: false,
              }
            : operand;
    });
    return this.sequenced(operands, (values) => {
        const parts = expression.strings.flatMap((text, index) => {
            const value = values[index];
            const operand = operands[index];
            return [
                ...(text === "" ? [] : [stringViewLiteral(text)]),
                ...(value === undefined || !operand
                    ? []
                    : [this.concatPart(value, operand.held, operand.node)]),
            ];
        });
        return parts.length === 0
            ? { cpp: "std::string()", held: "string" }
            : {
                  cpp: jsConcat(parts),
                  held: "string",
                  parts,
              };
    });
}
