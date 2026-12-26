import ts from "typescript";
import type { StorageFlowResult } from "./storage-flow.js";
import { FlowNode, isFunction } from "./storage-types.js";
import {
    unview,
    type IrExpression,
    type IrProgram,
    isCopy,
    leavesOut,
} from "./model.js";
import { walkFunction } from "./walk.js";

/**
 * The places that hold dynamic values. A native allocation one holds stays
 * native, boxed there (`bbl::ir::EngineObject` of its reference): only an
 * operation native code does not spell makes the allocation dynamic.
 */
export interface OpaquePlaces {
    readonly has: (place: FlowNode) => boolean;
    /** Every opaque place, and why it first was: the map only grows. */
    readonly all: ReadonlyMap<FlowNode, string>;
    /**
     * Makes a place opaque: its values are of several kinds, a dynamic
     * object's slot, or taken by an operation spelled for dynamic ones. What
     * such an operation gives is read back as the native value the analysis
     * follows there (`bbl::ir::unbox_native`).
     */
    readonly mark: (place: FlowNode, why: string) => void;
    /**
     * Makes opaque a place given a value the analysis does not follow, and
     * every place that value reaches: copies, reads of its properties and
     * elements, what its calls yield. One whose type says all of the value
     * reads it as its native objects instead (`isDataType`).
     */
    readonly taint: (place: FlowNode, why: string) => void;
}

/** The places each place's untracked value reaches by a read or a call, copies aside (`FlowNode.targets`). */
function reads(
    program: IrProgram,
    flow: StorageFlowResult,
): ReadonlyMap<FlowNode, ReadonlySet<FlowNode>> {
    const { nodes, fields, sites, setSites, mapSites, entryLoops } = flow;
    const reached = new Map<FlowNode, Set<FlowNode>>();
    const link = (
        from: IrExpression | undefined,
        to: FlowNode | undefined,
    ): void => {
        const on = from && nodes.get(from);
        if (!on || !to || on === to) return;
        const places = reached.get(on);
        if (places) places.add(to);
        else reached.set(on, new Set([to]));
    };
    const linkContainer = (from: IrExpression, at: ts.Node): void => {
        link(from, sites.get(at)?.element);
        link(from, setSites.get(at)?.element);
        link(from, mapSites.get(at)?.element);
    };
    for (const fn of program.functions)
        walkFunction(
            fn,
            (value) => {
                const result = nodes.get(value);
                switch (value.kind) {
                    case "property":
                        link(value.object, result);
                        return;
                    case "element": {
                        // A map entry's key or value is its map's.
                        const object = unview(value.object);
                        link(
                            (object.kind === "local" &&
                                entryLoops.get(object.local)) ||
                                value.object,
                            result,
                        );
                        return;
                    }
                    case "await":
                    case "iterated":
                        link(value.value, result);
                        return;
                    case "array":
                        for (const each of value.elements)
                            if (each.spread)
                                linkContainer(each.value, value.node);
                        return;
                    case "object-members":
                        for (const member of value.members)
                            if (isCopy(member))
                                for (const { name } of value.layout.fields)
                                    if (!leavesOut(member, name))
                                        link(
                                            member.value,
                                            fields.get(
                                                `${value.layout.id}.${name}`,
                                            ),
                                        );
                        return;
                    case "new-intrinsic":
                        for (const each of value.arguments)
                            linkContainer(each.value, value.node);
                        return;
                    case "call": {
                        const { callee } = value;
                        if (callee.kind === "function") return;
                        const operands: (IrExpression | undefined)[] =
                            callee.kind === "value"
                                ? [callee.value]
                                : "receiver" in callee
                                  ? [callee.receiver]
                                  : [];
                        if (callee.kind === "intrinsic")
                            for (const each of value.arguments)
                                operands.push(each.value);
                        const callbacks = value.arguments.flatMap((each) =>
                            (nodes.get(each.value)?.values ?? []).filter(
                                isFunction,
                            ),
                        );
                        for (const operand of operands) {
                            if (!operand) continue;
                            link(operand, result);
                            linkContainer(operand, value.node);
                            for (const callback of callbacks)
                                for (const parameter of callback.parameters)
                                    link(operand, nodes.get(parameter.local));
                        }
                        return;
                    }
                }
            },
            (statement) => {
                if (statement.kind === "for-of")
                    link(statement.iterable, nodes.get(statement.local));
            },
        );
    return reached;
}

export function createOpaquePlaces(
    program: IrProgram,
    flow: StorageFlowResult,
    /** Whether a place reads what it is given as the native objects it holds: a value goes no further as it is. */
    readsData: (place: FlowNode) => boolean,
): OpaquePlaces {
    const opaque = new Map<FlowNode, string>();
    const mark = (place: FlowNode, why: string): void => {
        if (!opaque.has(place)) opaque.set(place, why);
    };
    const tainted = new Set<FlowNode>();
    let reached: ReadonlyMap<FlowNode, ReadonlySet<FlowNode>> | undefined;
    const taint = (place: FlowNode, why: string): void => {
        const work = [place];
        for (let at = work.pop(); at; at = work.pop()) {
            // A place of primitives holds none.
            if (tainted.has(at) || at.demand?.length === 0 || readsData(at))
                continue;
            tainted.add(at);
            mark(at, why);
            // The places a value there reaches in one step.
            reached ??= reads(program, flow);
            for (const places of [at.targets, reached.get(at)])
                for (const each of places ?? [])
                    if (!tainted.has(each)) work.push(each);
        }
    };
    return {
        has: (place) => opaque.has(place),
        all: opaque,
        mark,
        taint,
    };
}
