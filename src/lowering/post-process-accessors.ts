import ts from "typescript";
import {
    postProcessComposite,
    postProcessEffect,
} from "../post-process-effects.js";
import { sharedPinnedContext } from "./context.js";
import { lowerPinnedBody } from "./pinned-body-lowerer.js";

/** The composite's own scalar state used by one inline pass's writer. */
interface CompositeScalarAccessor {
    property: string;
    effect: string;
    slot: number;
    getter: string;
    setter: string;
}

export function compositeScalarAccessors(
    intrinsic: string,
    properties: readonly string[],
    context = sharedPinnedContext(),
): CompositeScalarAccessor[] {
    const composite = postProcessComposite(intrinsic);
    if (!composite?.inlinePasses) return [];
    const { file, declaration } = context.functionDeclaration(
        composite.module,
        intrinsic,
    );
    const result: CompositeScalarAccessor[] = [];
    const checkEffect = (effectName: string, leaf: boolean): void => {
        const effect = postProcessEffect(effectName);
        if (!effect || (!leaf && effect.declaredIn !== intrinsic)) return;
        for (const [slot, param] of effect.params.entries()) {
            if (!properties.includes(param.path)) continue;
            if (
                param.owner ||
                typeof param.fallback !== "number" ||
                !/^[A-Za-z_$][\w$]*$/.test(param.path)
            )
                continue;
            if (leaf) {
                if (result.some((entry) => entry.property === param.path))
                    continue;
                result.push({
                    property: param.path,
                    effect: effectName,
                    slot,
                    getter: "    return parameter;",
                    setter: "    parameter = value;",
                });
                continue;
            }
            const getters = context.findNodes(
                declaration,
                (node): node is ts.GetAccessorDeclaration =>
                    ts.isGetAccessorDeclaration(node) &&
                    ts.isIdentifier(node.name) &&
                    node.name.text === param.path,
            );
            const setters = context.findNodes(
                declaration,
                (node): node is ts.SetAccessorDeclaration =>
                    ts.isSetAccessorDeclaration(node) &&
                    ts.isIdentifier(node.name) &&
                    node.name.text === param.path,
            );
            if (!getters.length || !setters.length) continue;
            const getter = getters[0]!;
            const setter = setters[0]!;
            const argument = setter.parameters[0]?.name;
            if (
                getters.length !== 1 ||
                setters.length !== 1 ||
                !getter.body ||
                !setter.body ||
                setter.parameters.length !== 1 ||
                !argument ||
                !ts.isIdentifier(argument)
            )
                return context.contractError(
                    declaration,
                    `Expected one scalar accessor pair for ${intrinsic}.${param.path}.`,
                );
            if (result.some((entry) => entry.property === param.path))
                context.contractError(
                    declaration,
                    `Composite scalar ${param.path} belongs to more than one inline pass.`,
                );
            const bindings = new Map([
                [
                    `params.${param.path}`,
                    { cpp: "parameter", type: "scalar" as const },
                ],
                [argument.text, { cpp: "value", type: "scalar" as const }],
            ]);
            result.push({
                property: param.path,
                effect: effectName,
                slot,
                getter: lowerPinnedBody(file, getter.body.statements, {
                    bindings,
                    calls: new Map(),
                    returnValue: (expression, lowerer) =>
                        expression
                            ? lowerer.expression(expression)
                            : context.contractError(
                                  getter,
                                  "Scalar getter must return a value.",
                              ),
                }),
                setter: lowerPinnedBody(file, setter.body.statements, {
                    bindings,
                    calls: new Map(),
                }),
            });
        }
    };
    for (const effectName of Object.values(composite.inlinePasses.effects))
        checkEffect(effectName, false);
    for (const effectNames of Object.values(composite.passes))
        for (const effectName of effectNames)
            if (effectName !== composite.inlinePasses.symbol)
                checkEffect(effectName, true);
    return result;
}

export function compositeScalarFunction(
    index: number,
    property: string,
    write: boolean,
): string {
    return `${write ? "set" : "get"}_composite_post_process_${index}_${property}`;
}

/**
 * A read of a composite's scalar `property`, or with `value` a write of
 * it, through its generated accessor (`compositeScalarFunction`).
 */
export function compositeScalarCpp(
    index: number,
    property: string,
    engine: string,
    task: string,
    value?: string,
): string {
    const write = value !== undefined;
    return `bbl::${compositeScalarFunction(index, property, write)}(${engine}, ${task}${write ? `, ${value}` : ""})`;
}
