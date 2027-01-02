/**
 * The Window's own properties, which the host answers (`innerWidth`,
 * `onresize`). The native Window object holds the program's properties alone
 * (`window.hook = ...`): one of the host's measures the program replaces is
 * there, where every read of it then looks first; a store to another would be
 * lost.
 */
import ts from "typescript";
import { isWindowMeasure } from "../compiler/type-facts.js";
import { isHostProperty, isTopLevelWindow } from "../compiler/symbols.js";
import {
    definedProperties,
    libraryArguments,
    namedFields,
} from "./literals.js";
import { generationValue, unview } from "./engine.js";
import {
    localInitializer,
    type IrExpression,
    type IrProgram,
} from "./model.js";
import { refusalUnit, refuse } from "./refusal.js";
import { rewriter, walkFunction } from "./walk.js";

/** Whether an expression is the Window, by one of its names or a local that holds it from its start. */
function readsWindow(expression: IrExpression): boolean {
    const read = unview(expression);
    if (read.kind === "global") return isTopLevelWindow(read.name);
    const held =
        read.kind === "local" ? localInitializer(read.local) : undefined;
    return held !== undefined && readsWindow(held);
}

/** Whether a descriptor gives its property a value or a getter: a literal without either keeps what the host answers. */
const givesValue = (descriptor: IrExpression): boolean => {
    const named = namedFields(descriptor);
    return !named || named.has("value") || named.has("get");
};

/** The program's own value of a measure it replaces, where the Window has one, else the host's. */
function replacedRead(
    checker: ts.TypeChecker,
    host: IrExpression & { readonly kind: "global" },
): IrExpression {
    const { node, type, name } = host;
    const window: IrExpression = {
        node,
        type: checker.getAnyType(),
        kind: "global",
        name: "window",
        windowUse: "properties",
    };
    return {
        node,
        type,
        kind: "conditional",
        test: {
            node,
            type: checker.getBooleanType(),
            kind: "binary",
            operator: "in",
            left: {
                node,
                type: checker.getStringType(),
                kind: "constant",
                value: name,
            },
            right: window,
        },
        then: {
            node,
            type,
            kind: "property",
            object: { ...window },
            name,
            optional: false,
        },
        otherwise: host,
    };
}

/**
 * Has the reads of each measure of the Window (`isWindowMeasure`) the
 * program replaces give what it put there, and refuses each other write,
 * delete or definition of a host property (`isHostProperty`) of the Window.
 */
export function replaceHostProperties(
    program: IrProgram,
    checker: ts.TypeChecker,
): void {
    const replaced = new Set<string>();
    /** A read of a measure of the Window held as another type (`(window as any).innerWidth`). */
    const readsMeasure = (
        value: IrExpression,
    ): value is IrExpression & { readonly kind: "property" } =>
        value.kind === "property" &&
        readsWindow(value.object) &&
        isWindowMeasure(checker, value.name);
    let measured = false;
    const check = (
        node: ts.Node,
        object: IrExpression,
        names: () => readonly unknown[],
        replaces: (name: string) => boolean,
    ): void => {
        if (!readsWindow(object)) return;
        const name = names().find((each): each is string => {
            if (typeof each !== "string" || !isHostProperty(checker, each))
                return false;
            if (!replaces(each) || !isWindowMeasure(checker, each)) return true;
            replaced.add(each);
            return false;
        });
        if (name !== undefined)
            refusalUnit(
                node,
                () =>
                    refuse(
                        node,
                        `A write to the Window's own property ${name}, which the host answers, is not spelled yet.`,
                    ),
                () => undefined,
            );
    };
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            switch (expression.kind) {
                case "property":
                    measured ||= readsMeasure(expression);
                    return;
                case "assign":
                case "update":
                case "delete": {
                    const { target } = expression;
                    const stores = (): boolean =>
                        expression.kind === "assign" && !expression.operator;
                    if (target.kind === "property")
                        check(
                            expression.node,
                            target.object,
                            () => [target.name],
                            stores,
                        );
                    else if (target.kind === "element")
                        check(
                            expression.node,
                            target.object,
                            () => [generationValue(target.index)],
                            stores,
                        );
                    return;
                }
                case "call": {
                    const defined = definedProperties(expression);
                    if (defined)
                        check(
                            expression.node,
                            defined.object,
                            () => [...defined.descriptors.keys()],
                            (name) =>
                                givesValue(defined.descriptors.get(name)!),
                        );
                    const [object, ...sources] =
                        libraryArguments(expression, "Object.assign") ?? [];
                    if (object)
                        for (const source of sources)
                            check(
                                expression.node,
                                object,
                                () =>
                                    checker
                                        .getPropertiesOfType(source.type)
                                        .map((each) => each.name),
                                () => true,
                            );
                }
            }
        });
    if (replaced.size === 0 && !measured) return;
    const reads = rewriter((value) => {
        if (value.kind === "global")
            return replaced.has(value.name)
                ? replacedRead(checker, value)
                : undefined;
        if (!readsMeasure(value)) return undefined;
        const host: IrExpression & { readonly kind: "global" } = {
            node: value.node,
            type: checker.getNumberType(),
            kind: "global",
            name: value.name,
        };
        return replaced.has(value.name) ? replacedRead(checker, host) : host;
    });
    for (const fn of program.functions) reads.rewriteOf(fn);
}
