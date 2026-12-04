import ts from "typescript";
import {
    arrayElementType,
    inheritsFrom,
    callSignatures,
    presentMembers,
    unionMembers,
    valueKindOf,
} from "../compiler/type-facts.js";
import {
    classMethod,
    type IrArgument,
    type IrBlock,
    type IrCallee,
    type IrExpression,
    type IrFunction,
    type IrLayout,
    type IrLocal,
    type IrPlace,
    type IrProgram,
    type IrRepresentation,
    type IrStatement,
    type IrStorage,
    type IrStored,
} from "./model.js";
import { walker, walkFunction } from "./walk.js";
import {
    pinnedHandleKind,
    pinnedResourceValueKind,
} from "../compiler/data-types/pinned-handles.js";
import type { HandleKind } from "../compiler/data-types/model.js";
import type { EngineObjectKind } from "../compiler/data-types/handles.js";
import {
    DOM_PLATFORM_HANDLES,
    isHandleKind,
    SCENE_NODE_HANDLES,
} from "../compiler/data-types/handles.js";
import { engineOperation, FRAME_GRAPH_CONTEXT } from "../engine-operations.js";
import { engineCallName, localInitializer, unview } from "./engine.js";
import { helperHandleRead } from "../compiler/properties.js";
import {
    declaredIn,
    declaredInDomLibrary,
    libraryName,
} from "../compiler/symbols.js";
import { isUiElementHandleType } from "../compiler/data-types/dom-handles.js";
import {
    domAudioHandleKind,
    platformHandleKind,
} from "../compiler/data-types.js";

/**
 * The native object an engine operation's value is, where its operation
 * yields a handle (`EngineOperation.result`): the pinned type may name
 * several (`AnimationGroup` is a glTF group's handle or a property group's
 * record), and the operation that made the value knows which.
 */
function producedHandle(value: IrExpression): HandleKind | undefined {
    const read = unview(value);
    const name = engineCallName(read);
    const operation = name === undefined ? undefined : engineOperation(name);
    // A mesh's clone is a mesh (`EngineOperation.cloneOf`).
    const cloned =
        operation?.cloneOf !== undefined && read.kind === "call"
            ? read.arguments[operation.cloneOf]?.value
            : undefined;
    if (cloned && engineHandleKind(cloned.type) === "mesh") return "mesh";
    const result = operation?.result ?? helperReadHandle(read);
    return result !== undefined && isHandleKind(result) ? result : undefined;
}

/**
 * The engine object a property rule's helper reads off an engine object
 * (`engine._device`), through a local bound once to such a read.
 */
export function helperReadHandle(
    value: IrExpression,
): EngineObjectKind | undefined {
    const read = unview(value);
    if (read.kind === "local") {
        const initializer = read.local.reassigned
            ? undefined
            : localInitializer(read.local);
        return initializer && helperReadHandle(initializer);
    }
    const owner =
        read.kind === "property"
            ? engineHandleKind(read.object.type)
            : undefined;
    return owner && read.kind === "property"
        ? helperHandleRead(owner, read.name, "", "")?.handle
        : undefined;
}

/** The program function a value is: a closure, or a binding nothing reassigns holding one. */
function calledFunction(value: IrExpression): IrFunction | undefined {
    const read = unview(value);
    if (read.kind === "closure") return read.function;
    if (read.kind === "local" && !read.local.reassigned) {
        const initializer = localInitializer(read.local);
        return initializer && calledFunction(initializer);
    }
    return undefined;
}

/** The array methods whose callback's first parameter is called with each element. */
const ELEMENT_CALLBACKS: readonly string[] = [
    "Array.prototype.map",
    "Array.prototype.forEach",
    "Array.prototype.filter",
    "Array.prototype.some",
    "Array.prototype.every",
    "Array.prototype.find",
    "Array.prototype.findIndex",
    "Array.prototype.flatMap",
];

/** Whether a representation holds its value unboxed. */
function unboxed(representation: IrRepresentation): boolean {
    return ["number", "string", "boolean", "bigint"].includes(
        representation.kind,
    );
}

/**
 * What a value can be, as the analysis tracks it: an object of a layout, a
 * function the program defines, or an array created at a site.
 */
type Allocation = IrLayout | IrFunction | ArraySite | MapSite;

/** A `Map` the program creates empty (`new Map()`): `element` its values. */
interface MapSite {
    readonly kind: "map-site";
    readonly node: ts.Node;
    readonly element: FlowNode;
}

/** An array the program creates: a literal, or an intrinsic's result (a `Set` created empty is one). */
interface ArraySite {
    readonly kind: "array-site";
    readonly node: ts.Node;
    readonly element: FlowNode;
}

/**
 * A set of allocations that flow into one place, and the constraints that
 * fire when it grows: copies into other nodes, and the property, element and
 * call rules that read what the set holds.
 */
class FlowNode {
    readonly values = new Set<Allocation>();
    readonly targets = new Set<FlowNode>();
    readonly rules: ((value: Allocation) => void)[] = [];
}

/**
 * Decides, for the whole program, which allocations each value, local,
 * field, return and array element can hold (an inclusion-based flow
 * analysis over the IR, to a fixed point), and how emission holds each
 * value (`IrRepresentation`, from its checked type). The analysis only
 * narrows: a view several layouts reach is spelled with a switch on the
 * layout id, one it cannot follow (an intrinsic's object result, `any`)
 * is `dynamic`. `engineObjects`: whether the program holds engine
 * objects at all (it reaches an engine, or is a page's realm).
 */
export function analyzeStorage(
    program: IrProgram,
    checker: ts.TypeChecker,
    engineObjects = true,
    bakedVideos = false,
): IrStorage {
    const nodes = new Map<object, FlowNode>();
    const fields = new Map<string, FlowNode>();
    const returns = new Map<IrFunction, FlowNode>();
    const receivers = new Map<IrFunction, FlowNode>();
    const sites = new Map<ts.Node, ArraySite>();
    const pending: [FlowNode, Allocation][] = [];

    const node = (key: object): FlowNode => {
        let found = nodes.get(key);
        if (!found) nodes.set(key, (found = new FlowNode()));
        return found;
    };
    const field = (layout: IrLayout, name: string): FlowNode => {
        const key = `${layout.id}.${name}`;
        let found = fields.get(key);
        if (!found) fields.set(key, (found = new FlowNode()));
        return found;
    };
    const returned = (fn: IrFunction): FlowNode => {
        let found = returns.get(fn);
        if (!found) returns.set(fn, (found = new FlowNode()));
        return found;
    };
    const receiver = (fn: IrFunction): FlowNode => {
        let found = receivers.get(fn);
        if (!found) receivers.set(fn, (found = new FlowNode()));
        return found;
    };
    const arraySite = (at: ts.Node): ArraySite => {
        let found = sites.get(at);
        if (!found)
            sites.set(
                at,
                (found = {
                    kind: "array-site",
                    node: at,
                    element: new FlowNode(),
                }),
            );
        return found;
    };
    /**
     * What each field slot is stored from: a value, or undefined for a
     * store the analysis does not see whole (a compound store, a copy, an
     * accessor), read by `producedSlot`.
     */
    const slotStores = new Map<FlowNode, (IrExpression | undefined)[]>();
    const storeInto = (slot: FlowNode, value: IrExpression | undefined) => {
        const stores = slotStores.get(slot);
        if (stores) stores.push(value);
        else slotStores.set(slot, [value]);
    };
    /**
     * The layouts whose objects may hold other properties than their
     * fields, or not in their order: a store of another name, a run-time
     * key, a delete, a spread, a computed member or an accessor, or a
     * library call that defines properties. Their reads go through the
     * object's shape (`IrStorage.field`).
     */
    const reshaped = new Set<IrLayout>();
    const reshapes = (on: FlowNode): void =>
        rule(on, (allocation) => {
            if (isLayout(allocation)) reshaped.add(allocation);
        });
    const add = (into: FlowNode, value: Allocation): void => {
        if (into.values.has(value)) return;
        into.values.add(value);
        pending.push([into, value]);
    };
    const flow = (from: FlowNode, into: FlowNode): void => {
        if (from === into || from.targets.has(into)) return;
        from.targets.add(into);
        for (const value of from.values) add(into, value);
    };
    const rule = (on: FlowNode, fire: (value: Allocation) => void): void => {
        on.rules.push(fire);
        for (const value of [...on.values]) fire(value);
    };
    const isLayout = (value: Allocation): value is IrLayout =>
        "fields" in value;
    const isFunction = (value: Allocation): value is IrFunction =>
        "body" in value;
    const isArraySite = (value: Allocation): value is ArraySite =>
        "kind" in value && value.kind === "array-site";
    const isMapSite = (value: Allocation): value is MapSite =>
        "kind" in value && value.kind === "map-site";
    const mapSites = new Map<ts.Node, MapSite>();
    const mapSite = (at: ts.Node): MapSite => {
        let found = mapSites.get(at);
        if (!found)
            mapSites.set(
                at,
                (found = {
                    kind: "map-site",
                    node: at,
                    element: new FlowNode(),
                }),
            );
        return found;
    };

    /** Binds a call's arguments to `fn`'s parameters and its result to `result`. */
    const call = (
        fn: IrFunction,
        args: readonly FlowNode[],
        result: FlowNode,
        self?: FlowNode,
    ): void => {
        fn.parameters.forEach((parameter, index) => {
            const into = node(parameter.local);
            if (parameter.rest) {
                const rest = arraySite(parameter.local.declaration);
                add(into, rest);
                for (const arg of args.slice(index)) flow(arg, rest.element);
            } else if (args[index]) flow(args[index], into);
        });
        flow(returned(fn), result);
        if (self) flow(self, receiver(fn));
    };

    const argumentNodes = (args: readonly IrArgument[]): FlowNode[] =>
        args.map((arg) => {
            const value = expression(arg.value);
            if (!arg.spread) return value;
            // A spread hands on its array's elements.
            const elements = new FlowNode();
            rule(value, (allocation) => {
                if (isArraySite(allocation)) flow(allocation.element, elements);
            });
            return elements;
        });

    /**
     * The node of a place's current value, and how to store into it;
     * `stored` the value a plain store gives it (`slotStores`).
     */
    const place = (
        target: IrPlace,
        fn: IrFunction,
        stored: IrExpression | undefined,
    ): FlowNode => {
        switch (target.kind) {
            case "local":
            case "static":
                return node(target.local);
            case "property": {
                const into = new FlowNode();
                const object = expression(target.object, fn);
                rule(object, (allocation) => {
                    if (isLayout(allocation)) {
                        const slot = field(allocation, target.name);
                        flow(into, slot);
                        flow(slot, into);
                        storeInto(slot, stored);
                        // A store of another name adds a property, but where a
                        // class accessor of that name takes it.
                        if (
                            !allocation.fields.some(
                                (each) => each.name === target.name,
                            ) &&
                            !classAccessor(allocation, target.name)
                        )
                            reshaped.add(allocation);
                    }
                });
                return into;
            }
            case "private": {
                const object = expression(target.object, fn);
                const member = target.name.member;
                if (member.kind === "accessor" && member.set)
                    call(
                        member.set,
                        [node(target.name)],
                        new FlowNode(),
                        object,
                    );
                return node(target.name);
            }
            case "element": {
                const into = new FlowNode();
                expression(target.index, fn);
                const object = expression(target.object, fn);
                rule(object, (allocation) => {
                    if (isArraySite(allocation)) {
                        flow(into, allocation.element);
                        flow(allocation.element, into);
                    }
                    if (isLayout(allocation)) reshaped.add(allocation);
                });
                return into;
            }
        }
    };

    /** The fields of the objects `source` holds flow into `layout`'s of the same names, `excluded` aside. */
    const copyFields = (
        source: FlowNode,
        layout: IrLayout,
        excluded: readonly string[],
    ): void =>
        rule(source, (allocation) => {
            if (isLayout(allocation))
                for (const copied of allocation.fields)
                    if (!excluded.includes(copied.name)) {
                        const slot = field(layout, copied.name);
                        flow(field(allocation, copied.name), slot);
                        storeInto(slot, undefined);
                    }
        });

    let current: IrFunction = program.entry;

    function expression(
        value: IrExpression,
        fn: IrFunction = current,
    ): FlowNode {
        const result = node(value);
        switch (value.kind) {
            case "constant":
                break;
            case "local":
                flow(node(value.local), result);
                break;
            case "this":
                flow(receiver(fn), result);
                break;
            case "property": {
                const object = expression(value.object, fn);
                rule(object, (allocation) => {
                    if (isLayout(allocation))
                        flow(field(allocation, value.name), result);
                });
                break;
            }
            case "element": {
                expression(value.index, fn);
                const object = expression(value.object, fn);
                rule(object, (allocation) => {
                    if (isArraySite(allocation))
                        flow(allocation.element, result);
                });
                break;
            }
            case "call":
                callee(
                    value.callee,
                    argumentNodes(value.arguments),
                    result,
                    value,
                    fn,
                );
                break;
            case "new": {
                add(result, value.class.layout);
                const construct = value.class.construct;
                if (construct)
                    call(
                        construct,
                        argumentNodes(value.arguments),
                        new FlowNode(),
                        result,
                    );
                break;
            }
            case "new-intrinsic": {
                const args = argumentNodes(value.arguments);
                // An array (`new Array(n)` or of its arguments), and a Map
                // or a Set created empty, whose stores the analysis sees;
                // another library object holds no program allocation it
                // follows.
                if (value.name === "Array") {
                    const site = arraySite(value.node);
                    add(result, site);
                    for (const arg of args) flow(arg, site.element);
                } else if (value.name === "Set" && args.length === 0)
                    add(result, arraySite(value.node));
                else if (value.name === "Map" && args.length === 0)
                    add(result, mapSite(value.node));
                break;
            }
            case "object":
                add(result, value.layout);
                value.layout.fields.forEach((slot, index) => {
                    const into = field(value.layout, slot.name);
                    flow(expression(value.fields[index]!, fn), into);
                    storeInto(into, value.fields[index]);
                });
                break;
            case "object-members":
                add(result, value.layout);
                if (value.members.some((member) => member.kind !== "field"))
                    reshaped.add(value.layout);
                for (const member of value.members) {
                    if (member.kind === "spread") {
                        copyFields(
                            expression(member.value, fn),
                            value.layout,
                            [],
                        );
                        continue;
                    }
                    // A run-time key may set any of the layout's fields.
                    if (member.kind === "keyed") {
                        expression(member.key, fn);
                        const stored = expression(member.value, fn);
                        for (const slot of value.layout.fields) {
                            const into = field(value.layout, slot.name);
                            flow(stored, into);
                            storeInto(into, member.value);
                        }
                        continue;
                    }
                    const slot = field(
                        value.layout,
                        value.layout.fields[member.field]!.name,
                    );
                    if (member.kind === "field") {
                        flow(expression(member.value, fn), slot);
                        storeInto(slot, member.value);
                        continue;
                    }
                    storeInto(slot, undefined);
                    // An accessor runs on the object: its getter's result is
                    // the field's value, its setter's parameter what is stored.
                    if (member.get) call(member.get, [], slot, result);
                    if (member.set)
                        call(member.set, [slot], new FlowNode(), result);
                }
                break;
            case "delete":
                place(value.target, fn, undefined);
                reshapes(node(value.target.object));
                break;
            case "optional-chain":
                flow(expression(value.value, fn), result);
                break;
            case "regexp":
                break;
            case "construct":
                expression(value.target, fn);
                argumentNodes(value.arguments);
                break;
            case "tagged-template":
                callee(
                    value.callee,
                    [
                        new FlowNode(),
                        ...value.values.map((part) => expression(part, fn)),
                    ],
                    result,
                    value,
                    fn,
                );
                break;
            case "yield":
                if (value.value) expression(value.value, fn);
                break;
            case "super-property":
                expression(value.receiver, fn);
                break;
            case "has-private":
                expression(value.object, fn);
                break;
            // A private name's values are one node for every object holding it.
            case "private": {
                const object = expression(value.object, fn);
                const member = value.name.member;
                if (member.kind === "method") add(result, member.function);
                else if (member.kind === "accessor") {
                    if (member.get) call(member.get, [], result, object);
                } else flow(node(value.name), result);
                break;
            }
            case "iterated":
                expression(value.value, fn);
                break;
            case "dynamic-import":
                expression(value.specifier, fn);
                break;
            case "object-rest":
                add(result, value.layout);
                reshaped.add(value.layout);
                copyFields(
                    expression(value.value, fn),
                    value.layout,
                    value.excluded,
                );
                break;
            case "array": {
                const site = arraySite(value.node);
                add(result, site);
                for (const element of argumentNodes(value.elements))
                    flow(element, site.element);
                break;
            }
            case "closure":
                add(result, value.function);
                break;
            case "unary":
                expression(value.operand, fn);
                break;
            case "binary":
                expression(value.left, fn);
                expression(value.right, fn);
                break;
            case "logical":
                flow(expression(value.left, fn), result);
                flow(expression(value.right, fn), result);
                break;
            case "conditional":
                expression(value.test, fn);
                flow(expression(value.then, fn), result);
                flow(expression(value.otherwise, fn), result);
                break;
            case "assign": {
                const into = place(
                    value.target,
                    fn,
                    value.operator === undefined ? value.value : undefined,
                );
                const stored = expression(value.value, fn);
                flow(stored, into);
                flow(into, result);
                break;
            }
            case "update":
                place(value.target, fn, undefined);
                break;
            case "template":
                for (const part of value.values) expression(part, fn);
                break;
            case "await":
            case "view":
                flow(expression(value.value, fn), result);
                break;
            case "sequence": {
                let last: FlowNode | undefined;
                for (const part of value.expressions)
                    last = expression(part, fn);
                if (last) flow(last, result);
                break;
            }
        }
        return result;
    }

    function callee(
        target: IrCallee,
        args: readonly FlowNode[],
        result: FlowNode,
        at: IrExpression,
        fn: IrFunction,
    ): void {
        switch (target.kind) {
            case "function":
                call(
                    target.function,
                    args,
                    result,
                    target.receiver && expression(target.receiver, fn),
                );
                return;
            case "keyed-method":
                expression(target.receiver, fn);
                expression(target.key, fn);
                return;
            case "private": {
                const self = expression(target.receiver, fn);
                const member = target.name.member;
                if (member.kind === "method") {
                    call(member.function, args, result, self);
                    return;
                }
                const held = new FlowNode();
                if (member.kind === "accessor") {
                    if (member.get) call(member.get, [], held, self);
                } else flow(node(target.name), held);
                rule(held, (allocation) => {
                    if (isFunction(allocation))
                        call(allocation, args, result, self);
                });
                return;
            }
            case "super-library":
                return;
            case "super":
                if (target.class.construct)
                    call(
                        target.class.construct,
                        args,
                        new FlowNode(),
                        receiver(fn),
                    );
                return;
            case "super-method": {
                const self = expression(target.receiver, fn);
                const found = classMethod(target.class, target.name);
                if (found) call(found, args, result, self);
                return;
            }
            case "value": {
                const value = expression(target.value, fn);
                rule(value, (allocation) => {
                    if (isFunction(allocation)) call(allocation, args, result);
                });
                return;
            }
            case "method": {
                const object = expression(target.receiver, fn);
                rule(object, (allocation) => {
                    if (!isLayout(allocation)) return;
                    const found = classMethod(allocation.class, target.name);
                    if (found) {
                        call(found, args, result, object);
                        return;
                    }
                    // A field holding a function, called as a method.
                    rule(field(allocation, target.name), (held) => {
                        if (isFunction(held)) call(held, args, result, object);
                    });
                });
                return;
            }
            case "intrinsic":
                intrinsic(target.name, target.receiver, args, result, at, fn);
                if (PROPERTY_DEFINING_INTRINSICS.has(target.name) && args[0])
                    reshapes(args[0]);
                return;
        }
    }

    /**
     * The flows of the library operations the frontend names: an array's
     * elements through its methods and their callbacks. Every other
     * intrinsic's result holds no program allocation.
     */
    function intrinsic(
        name: string,
        receiverValue: IrExpression | undefined,
        args: readonly FlowNode[],
        result: FlowNode,
        at: IrExpression,
        fn: IrFunction,
    ): void {
        const self = receiverValue && expression(receiverValue, fn);
        const elements = (each: (element: FlowNode) => void): void => {
            if (self)
                rule(self, (allocation) => {
                    if (isArraySite(allocation)) each(allocation.element);
                });
        };
        const callback = (
            index: number,
            parameters: readonly FlowNode[],
            callbackResult: FlowNode,
        ): void => {
            const value = args[index];
            if (value)
                rule(value, (allocation) => {
                    if (isFunction(allocation))
                        call(allocation, parameters, callbackResult);
                });
        };
        const values = (each: (element: FlowNode) => void): void => {
            if (self)
                rule(self, (allocation) => {
                    if (isMapSite(allocation)) each(allocation.element);
                });
        };
        switch (name) {
            case "Array.prototype.push":
            case "Array.prototype.unshift":
            case "Set.prototype.add":
                elements((element) => {
                    for (const arg of args) flow(arg, element);
                });
                // `set.add(v)` returns the set.
                if (self && name === "Set.prototype.add") flow(self, result);
                return;
            case "Array.prototype.fill":
                elements((element) => {
                    if (args[0]) flow(args[0], element);
                });
                return;
            case "Array.prototype.splice": {
                const site = arraySite(at.node);
                add(result, site);
                elements((element) => {
                    flow(element, site.element);
                    for (const arg of args.slice(2)) flow(arg, element);
                });
                return;
            }
            case "Array.from":
            case "Array.of": {
                const site = arraySite(at.node);
                add(result, site);
                if (name === "Array.of")
                    for (const arg of args) flow(arg, site.element);
                else if (args[1]) {
                    // The mapping function's result for each element.
                    const element = new FlowNode();
                    if (args[0])
                        rule(args[0], (allocation) => {
                            if (isArraySite(allocation))
                                flow(allocation.element, element);
                        });
                    callback(1, [element, new FlowNode()], site.element);
                } else if (args[0])
                    rule(args[0], (allocation) => {
                        if (isArraySite(allocation))
                            flow(allocation.element, site.element);
                    });
                return;
            }
            case "Map.prototype.set":
                values((element) => {
                    if (args[1]) flow(args[1], element);
                });
                // `map.set(k, v)` returns the map.
                if (self) flow(self, result);
                return;
            case "Map.prototype.get":
                values((element) => flow(element, result));
                return;
            case "Map.prototype.forEach":
                values((element) => callback(0, [element], new FlowNode()));
                return;
            case "Set.prototype.forEach":
                elements((element) =>
                    callback(0, [element, element], new FlowNode()),
                );
                return;
            case "Array.prototype.pop":
            case "Array.prototype.shift":
            case "Array.prototype.at":
            case "Array.prototype.find":
            case "Array.prototype.findLast":
                elements((element) => flow(element, result));
                if (name.startsWith("Array.prototype.find"))
                    elements((element) =>
                        callback(0, [element], new FlowNode()),
                    );
                return;
            case "Array.prototype.forEach":
            case "Array.prototype.some":
            case "Array.prototype.every":
            case "Array.prototype.findIndex":
                elements((element) => callback(0, [element], new FlowNode()));
                return;
            case "Array.prototype.filter":
            case "Array.prototype.slice":
            case "Array.prototype.concat":
            case "Array.prototype.reverse":
            case "Array.prototype.sort": {
                const site = arraySite(at.node);
                add(result, site);
                elements((element) => {
                    flow(element, site.element);
                    if (
                        name === "Array.prototype.filter" ||
                        name === "Array.prototype.sort"
                    )
                        callback(0, [element, element], new FlowNode());
                });
                if (name === "Array.prototype.concat")
                    for (const arg of args)
                        rule(arg, (allocation) => {
                            if (isArraySite(allocation))
                                flow(allocation.element, site.element);
                        });
                return;
            }
            case "Array.prototype.map": {
                const site = arraySite(at.node);
                add(result, site);
                elements((element) => callback(0, [element], site.element));
                return;
            }
            case "Array.prototype.reduce": {
                const accumulator = new FlowNode();
                if (args[1]) flow(args[1], accumulator);
                elements((element) => {
                    flow(element, accumulator);
                    callback(0, [accumulator, element], accumulator);
                });
                flow(accumulator, result);
                return;
            }
            default:
                return;
        }
    }

    function block(body: IrBlock, fn: IrFunction): void {
        for (const statement of body.statements) statementFlows(statement, fn);
    }

    function statementFlows(statement: IrStatement, fn: IrFunction): void {
        switch (statement.kind) {
            case "expression":
                expression(statement.value, fn);
                return;
            case "declare":
                if (statement.initializer)
                    flow(
                        expression(statement.initializer, fn),
                        node(statement.local),
                    );
                return;
            case "block":
            case "labeled":
                block(statement.body, fn);
                return;
            case "if":
                expression(statement.test, fn);
                block(statement.then, fn);
                if (statement.otherwise) block(statement.otherwise, fn);
                return;
            case "loop":
                if (statement.test) expression(statement.test, fn);
                if (statement.update) expression(statement.update, fn);
                block(statement.body, fn);
                return;
            case "for-of": {
                const iterable = expression(statement.iterable, fn);
                const local = node(statement.local);
                rule(iterable, (allocation) => {
                    if (isArraySite(allocation))
                        flow(allocation.element, local);
                });
                block(statement.body, fn);
                return;
            }
            case "for-in":
                expression(statement.object, fn);
                block(statement.body, fn);
                return;
            case "switch":
                expression(statement.discriminant, fn);
                for (const each of statement.cases) {
                    if (each.test) expression(each.test, fn);
                    block(each.body, fn);
                }
                return;
            case "break":
            case "continue":
                return;
            case "return":
                if (statement.value)
                    flow(expression(statement.value, fn), returned(fn));
                return;
            case "throw":
                expression(statement.value, fn);
                return;
            case "try":
                block(statement.body, fn);
                if (statement.handler) block(statement.handler, fn);
                if (statement.finalizer) block(statement.finalizer, fn);
                return;
        }
    }

    // An accessor runs on the instances of its class and of the classes
    // extending it: its getter's result is the property's value, its
    // setter's parameter what is stored.
    for (const layout of program.layouts)
        for (let owner = layout.class; owner; owner = owner.base)
            for (const [name, accessor] of owner.accessors) {
                const slot = field(layout, name);
                storeInto(slot, undefined);
                const self = new FlowNode();
                add(self, layout);
                if (accessor.get) call(accessor.get, [], slot, self);
                if (accessor.set)
                    call(accessor.set, [slot], new FlowNode(), self);
            }
    for (const fn of program.functions) {
        current = fn;
        for (const parameter of fn.parameters)
            if (parameter.initializer)
                flow(
                    expression(parameter.initializer, fn),
                    node(parameter.local),
                );
        block(fn.body, fn);
    }
    // To the fixed point: each allocation a node gains fires its rules and
    // reaches its targets once.
    for (let next = pending.pop(); next; next = pending.pop()) {
        const [at, value] = next;
        for (const target of at.targets) add(target, value);
        for (const fire of at.rules) fire(value);
    }

    // A function's layouts are those its calls return.
    const storedNode = (value: IrStored): FlowNode | undefined =>
        "body" in value
            ? returns.get(value)
            : "layout" in value && "field" in value
              ? fields.get(`${value.layout.id}.${value.field.name}`)
              : nodes.get(value);

    /** The one native object every store of a field slot produces (`producedHandle`). */
    const producedSlot = (layout: IrLayout, name: string) => {
        const slot = fields.get(`${layout.id}.${name}`);
        const stores = (slot && slotStores.get(slot)) ?? [];
        const handles = new Set(
            stores.map((stored) => stored && producedHandle(stored)),
        );
        const [handle] = handles;
        return handles.size === 1 ? handle : undefined;
    };
    /**
     * The native object a read of an object's field holds where the field
     * of every object it may be is a `producedSlot` of that one object: a
     * property of that name, or an element at a run-time key of any field
     * (a record of property animation groups indexed by state).
     */
    const fieldProduced = (value: IrExpression): HandleKind | undefined => {
        const read = unview(value);
        if (read.kind !== "property" && read.kind !== "element")
            return undefined;
        const objects = [...(nodes.get(read.object)?.values ?? [])];
        if (objects.length === 0 || !objects.every(isLayout)) return undefined;
        const handles = new Set(
            objects.flatMap((layout) =>
                read.kind === "property"
                    ? [producedSlot(layout, read.name)]
                    : layout.fields.length === 0
                      ? [undefined]
                      : layout.fields.map((each) =>
                            producedSlot(layout, each.name),
                        ),
            ),
        );
        const [handle] = handles;
        return handles.size === 1 ? handle : undefined;
    };
    /** The native object a value is where an operation or a field read produces it. */
    const produces = (value: IrExpression): HandleKind | undefined =>
        producedHandle(value) ?? fieldProduced(value);

    // The engine object a local holds where every store of it is an engine
    // operation yielding one native object, or a field read of one
    // (`produces`).
    const producedLocals = new Map<IrLocal, HandleKind | undefined>();
    const produce = (local: IrLocal, value: IrExpression): void => {
        const produced = produces(value);
        const known = producedLocals.get(local);
        producedLocals.set(
            local,
            producedLocals.has(local) && known !== produced
                ? undefined
                : produced,
        );
    };
    for (const fn of program.functions)
        walkFunction(
            fn,
            (expression) => {
                if (
                    expression.kind === "assign" &&
                    (expression.target.kind === "local" ||
                        expression.target.kind === "static")
                )
                    produce(expression.target.local, expression.value);
            },
            (statement) => {
                if (statement.kind === "declare" && statement.initializer)
                    produce(statement.local, statement.initializer);
            },
        );
    // A parameter whose type names engine objects of several kinds
    // (`SceneNode`) holds the one kind every call passes it (a MeshLoD
    // instance): a direct call's argument, or an element of the array an
    // element callback (`instances.map(determinantSign)`) is called over.
    const passed = new Map<IrLocal, HandleKind | undefined>();
    const pass = (local: IrLocal, kind: HandleKind | undefined): void =>
        void passed.set(
            local,
            passed.has(local) && passed.get(local) !== kind ? undefined : kind,
        );
    const handleOf = (type: ts.Type): HandleKind | undefined => {
        const held = representationOf(checker, type, bakedVideos);
        return held.kind === "handle" ? held.handle : undefined;
    };
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (expression.kind !== "call") return;
            const { callee } = expression;
            if (callee.kind === "function")
                callee.function.parameters.forEach((parameter, index) => {
                    const argument = expression.arguments[index];
                    pass(
                        parameter.local,
                        argument && !argument.spread
                            ? (produces(argument.value) ??
                                  handleOf(argument.value.type))
                            : undefined,
                    );
                });
            const callback = expression.arguments[0]?.value;
            const element =
                callee.kind === "intrinsic" &&
                callee.receiver &&
                ELEMENT_CALLBACKS.includes(callee.name)
                    ? arrayElementType(checker, callee.receiver.type)
                    : undefined;
            const [parameter] =
                (callback && calledFunction(callback)?.parameters) ?? [];
            if (element && parameter) pass(parameter.local, handleOf(element));
        });
    // Only a kind the declared one cannot hold (a scene node's handle holds
    // a mesh's) changes how the parameter is held.
    for (const [local, kind] of passed) {
        const declared = handleOf(local.type);
        if (
            kind !== undefined &&
            declared !== undefined &&
            kind !== declared &&
            !(
                declared === "scene-node" &&
                SCENE_NODE_HANDLES.some((each) => each === kind)
            ) &&
            !producedLocals.has(local)
        )
            producedLocals.set(local, kind);
    }
    /**
     * A value of `type` held as the native object a producer yields: a
     * handle-held one, or one whose type does not say (a member the
     * typings keep private, `engine._device`, checks as the error type).
     */
    const produced = (
        type: ts.Type,
        handle: HandleKind | undefined,
    ): IrRepresentation => {
        const checked = representationOf(checker, type, bakedVideos);
        return handle === undefined
            ? checked
            : checked.kind === "handle"
              ? { ...checked, handle }
              : type.flags & ts.TypeFlags.Any
                ? { kind: "handle", handle, absent: "none" }
                : checked;
    };

    const numericOperands = lenientNumberReads(program, checker);

    const representation = (value: IrStored): IrRepresentation => {
        if ("body" in value) {
            const result = representationOf(
                checker,
                value.returnType,
                bakedVideos,
            );
            return {
                kind: "function",
                parameters: value.parameters.map((parameter) =>
                    representationOf(
                        checker,
                        parameter.local.type,
                        bakedVideos,
                    ),
                ),
                // A result that may be an unchecked undefined is never unboxed.
                result:
                    unboxed(result) && returnsUnchecked(value)
                        ? { kind: "dynamic" }
                        : result,
                absent: "none",
            };
        }
        if ("layout" in value && "field" in value)
            return representationOf(checker, value.field.type, bakedVideos);
        if (!("kind" in value))
            return unchecked.has(value)
                ? { kind: "dynamic" }
                : produced(value.type, producedLocals.get(value));
        // A view (`!`, `as`) has no run-time effect: it holds its value as
        // the value is held. A primitive the program asserts present
        // (`buf[i]!`) is held unboxed, checked when it is read.
        if (value.kind === "view") {
            const inner = representation(value.value);
            if (inner.kind !== "dynamic" || !ts.isNonNullExpression(value.node))
                return inner;
            const checked = representationOf(checker, value.type, bakedVideos);
            return unboxed(checked) ? checked : inner;
        }
        // A frame-graph context's graph is natively the context itself.
        if (
            value.kind === "property" &&
            value.name === FRAME_GRAPH_CONTEXT.graph
        ) {
            const object = representation(value.object);
            if (
                object.kind === "resource" &&
                object.resource === "frame-graph-context-handle"
            )
                return object;
        }
        const checked = produced(
            value.type,
            value.kind === "local"
                ? producedLocals.get(value.local)
                : produces(value),
        );
        // A handle local given other engine objects, or a field given a
        // value held dynamic, is read as it is held. A number read whose
        // consumer takes undefined as NaN is held as a number, its
        // undefined NaN (`IrStorage.lenient`).
        return (unboxed(checked) &&
            mayBeUnchecked(value) &&
            !(checked.kind === "number" && lenient(value))) ||
            (checked.kind === "handle" &&
                ((value.kind === "local" && unchecked.has(value.local)) ||
                    (value.kind === "property" &&
                        uncheckedFields.has(value.name) &&
                        !["handle", "resource"].includes(
                            representation(value.object).kind,
                        ))))
            ? { kind: "dynamic" }
            : checked;
    };

    /**
     * Whether a function may return an unchecked undefined (`row =>
     * row.code?.startsWith("n")`, typed boolean): a return whose value
     * `mayBeUnchecked`. A function in the middle of its own question
     * (recursion) answers no for that call.
     */
    const resultUnchecked = new Map<IrFunction, boolean>();
    const returnsUnchecked = (fn: IrFunction): boolean => {
        const known = resultUnchecked.get(fn);
        if (known !== undefined) return known;
        resultUnchecked.set(fn, false);
        let found = false;
        walker(
            () => undefined,
            (statement) => {
                if (
                    !found &&
                    statement.kind === "return" &&
                    statement.value &&
                    mayBeUnchecked(statement.value)
                )
                    found = true;
            },
        ).block(fn.body);
        resultUnchecked.set(fn, found);
        return found;
    };

    /**
     * Whether an expression may be the undefined of an unchecked read
     * whatever its checked type says: an element read past the end, an
     * optional chain that stops, an index signature's missing key, a
     * property its object lacks, a null or undefined constant, and what
     * passes them on (`??`'s and `||`'s right side, `&&`, a
     * conditional's arms, an assignment, a local holding one). Such a
     * value is never held unboxed.
     */
    const mayBeUnchecked = (value: IrExpression): boolean => {
        // What a part passes on: a value that may be unchecked, whatever its
        // type (`last && same(last)` returns an absent `last`), or one held
        // dynamic though its checked type is unboxed.
        const forced = (part: IrExpression): boolean =>
            mayBeUnchecked(part) ||
            (representation(part).kind === "dynamic" &&
                unboxed(representationOf(checker, part.type, bakedVideos)));
        switch (value.kind) {
            // A constant null or undefined (a declared field's first value)
            // holds no number, whatever the type it is given.
            case "constant":
                return value.value === null || value.value === undefined;
            case "element":
            case "optional-chain":
                return true;
            // An object may lack a property its type names (`{} as T`, a
            // partial record): the read is undefined until the analysis
            // proves the field present.
            case "property": {
                // A string's or an array's length is always a number.
                const object = representation(value.object).kind;
                return !(
                    value.name === "length" &&
                    (object === "string" || object === "array")
                );
            }
            case "call":
                return (
                    value.optional ||
                    (value.callee.kind === "function" &&
                        returnsUnchecked(value.callee.function))
                );
            case "local":
                return unchecked.has(value.local);
            // The checker types `a ?? b` as `a`'s type where it deems `a`
            // never nullish, which an unchecked read of `a` may be: `b`,
            // which that type omits, is the result then.
            case "logical":
                return forced(value.right) || forced(value.left);
            case "conditional":
                return forced(value.then) || forced(value.otherwise);
            case "assign":
                return value.operator === undefined && forced(value.value);
            case "sequence": {
                const last = value.expressions.at(-1);
                return last !== undefined && forced(last);
            }
            default:
                return false;
        }
    };

    /** Whether `value` holds an engine object other than the handle `into` holds. */
    const otherEngineObject = (
        into: IrRepresentation,
        value: IrExpression,
    ): boolean => {
        const from = representation(value);
        return (
            into.kind === "handle" &&
            (from.kind === "resource" ||
                (from.kind === "handle" && from.handle !== into.handle))
        );
    };

    /** A property or element read of a number whose consumer takes undefined as NaN. */
    function lenient(value: IrExpression): boolean {
        return (
            (value.kind === "element" || value.kind === "property") &&
            numericOperands.has(value) &&
            representationOf(checker, value.type, bakedVideos).kind === "number"
        );
    }

    // The locals an unchecked value may be stored in, to a fixed point.
    const unchecked = new Set<IrLocal>();
    const stores: [IrLocal, IrExpression][] = [];
    // The object literals' fields a value may be stored in, by name: one
    // whose type names an engine object, given a value held dynamic (a
    // proxy), is read dynamic wherever a property of its name is.
    const uncheckedFields = new Set<string>();
    const fieldStores: [string, IrExpression][] = [];
    // The locals a compound store or an update writes besides.
    const rewritten = new Set<IrLocal>();
    for (const fn of program.functions)
        walkFunction(
            fn,
            (expression) => {
                if (expression.kind === "object")
                    expression.layout.fields.forEach((field, index) =>
                        fieldStores.push([
                            field.name,
                            expression.fields[index]!,
                        ]),
                    );
                if (
                    (expression.kind === "assign" ||
                        expression.kind === "update") &&
                    (expression.target.kind === "local" ||
                        expression.target.kind === "static")
                ) {
                    if (
                        expression.kind === "assign" &&
                        expression.operator === undefined
                    )
                        stores.push([
                            expression.target.local,
                            expression.value,
                        ]);
                    else rewritten.add(expression.target.local);
                }
            },
            (statement) => {
                if (statement.kind === "declare" && statement.initializer)
                    stores.push([statement.local, statement.initializer]);
            },
        );
    for (let changed = true; changed;) {
        changed = false;
        for (const [local, value] of stores) {
            if (unchecked.has(local)) continue;
            const held = produced(local.type, producedLocals.get(local));
            // An unboxed local holds an unchecked value dynamic; any other but
            // an engine handle (a Value either way) passes its absence on
            // (`last && same(last)` with `last = data[data.length - 1]`).
            // A handle local given another engine object, which a cast
            // (`node as unknown as Mesh`) does not convert, or a plain
            // object a cast names one (`{ ... } as unknown as
            // HTMLCanvasElement`, a proxy), holds it dynamic.
            if (
                unboxed(held)
                    ? representation(value).kind === "dynamic" &&
                      unboxed(
                          representationOf(checker, value.type, bakedVideos),
                      )
                    : held.kind === "handle"
                      ? otherEngineObject(representation(local), value) ||
                        ["object", "object-members", "array"].includes(
                            unview(value).kind,
                        )
                      : mayBeUnchecked(value)
            ) {
                unchecked.add(local);
                changed = true;
            }
        }
        for (const [name, value] of fieldStores)
            if (
                !uncheckedFields.has(name) &&
                representationOf(checker, value.type, bakedVideos).kind ===
                    "handle" &&
                representation(value).kind === "dynamic"
            ) {
                uncheckedFields.add(name);
                changed = true;
            }
    }
    // The library class whose construction is every value a variable
    // holds, absence aside (`var observer = null; ... observer = new
    // MutationObserver(check)`): a method called on it is that class's
    // wherever it is read. A parameter, a loop's or a destructured local,
    // or one a compound store writes, holds values no store here shows.
    const constructed = new Map<IrLocal, string | false>();
    for (const [local, value] of stores) {
        const read = unview(value);
        if (
            read.kind === "constant" &&
            (read.value === null || read.value === undefined)
        )
            continue;
        const known = constructed.get(local);
        constructed.set(
            local,
            read.kind === "new-intrinsic" &&
                (known === undefined || known === read.name)
                ? read.name
                : false,
        );
    }
    const libraryClass = (value: IrExpression): string | undefined => {
        const read = unview(value);
        const local = read.kind === "local" ? read.local : undefined;
        if (!local || rewritten.has(local)) return undefined;
        const declaration = local.declaration;
        const statement = ts.isVariableDeclaration(declaration)
            ? declaration.parent.parent
            : undefined;
        if (
            !statement ||
            ts.isForOfStatement(statement) ||
            ts.isForInStatement(statement)
        )
            return undefined;
        return constructed.get(local) || undefined;
    };
    return {
        libraryClass,
        lenient,
        field: (value) => {
            const [layout, ...others] = [
                ...(nodes.get(value.object)?.values ?? []),
            ];
            // One layout, or literals of one key list, which share a shape.
            const keys = (each: IrLayout) =>
                each.fields.map((field) => field.name).join("\0");
            if (
                !layout ||
                !isLayout(layout) ||
                reshaped.has(layout) ||
                !others.every(
                    (other) =>
                        isLayout(other) &&
                        other.kind === "literal" &&
                        layout.kind === "literal" &&
                        keys(other) === keys(layout) &&
                        !reshaped.has(other),
                )
            )
                return undefined;
            const slot = layout.fields.findIndex(
                (each) => each.name === value.name,
            );
            // A class accessor of the name runs before an own property.
            if (classAccessor(layout, value.name)) return undefined;
            return slot < 0 ? undefined : { layout, slot };
        },
        // A program holding no engine holds no engine object: a value its
        // type names one of is any value (an empty list typed as handles).
        representation: (value) => {
            const held = representation(value);
            return !engineObjects &&
                (held.kind === "handle" || held.kind === "resource")
                ? { kind: "dynamic" }
                : held;
        },
        layouts: (value) =>
            [...(storedNode(value)?.values ?? [])]
                .filter(isLayout)
                .sort((left, right) => left.id - right.id),
    };
}

type Absent = "none" | "null" | "undefined" | "both";

/**
 * How a value of `type` is held: a primitive kind, an object, an array of
 * a held element, a function, or `dynamic` where the type mixes kinds a
 * native value cannot hold together (`string | number`, `unknown`,
 * `any`, a nullable primitive), or holds only `null` or `undefined`.
 */
export function representationOf(
    checker: ts.TypeChecker,
    type: ts.Type,
    bakedVideos = false,
): IrRepresentation {
    // A generic type (`HTMLElementTagNameMap[K]`) is held as its constraint
    // is where that is an engine object, an element of whichever tag.
    if (
        type.flags &
        (ts.TypeFlags.TypeParameter | ts.TypeFlags.IndexedAccess)
    ) {
        const constraint = checker.getBaseConstraintOfType(type);
        const held =
            constraint && constraint !== type
                ? representationOf(checker, constraint, bakedVideos)
                : undefined;
        if (held?.kind === "handle") return held;
    }
    let hasNull = false;
    let hasUndefined = false;
    const present: ts.Type[] = [];
    for (const member of unionMembers(type)) {
        const kind = valueKindOf(member);
        if (kind === "null") hasNull = true;
        else if (kind === "undefined" || kind === "void") hasUndefined = true;
        else present.push(member);
    }
    const absent: Absent =
        hasNull && hasUndefined
            ? "both"
            : hasNull
              ? "null"
              : hasUndefined
                ? "undefined"
                : "none";
    if (present.length === 0) return { kind: "dynamic" };
    // A resource value is its native value, whatever its members.
    const resources = new Set(
        present.map((member) => pinnedResourceValueKind(member)),
    );
    const resource = [...resources][0];
    if (resources.size === 1 && resource !== undefined)
        return { kind: "resource", resource, absent };
    // An engine object is its native handle, whatever its members.
    const handles = new Set(
        present.map((member) => nativeHandleKind(member, bakedVideos)),
    );
    const handle = [...handles][0];
    if (handles.size === 1 && handle !== undefined)
        return { kind: "handle", handle, absent };
    const kinds = new Set(present.map((member) => heldKind(checker, member)));
    if (kinds.size !== 1) return { kind: "dynamic" };
    const kind = [...kinds][0]!;
    switch (kind) {
        case "number":
        case "string":
        case "boolean":
        case "bigint":
            return absent === "none" ? { kind } : { kind: "dynamic" };
        case "array": {
            const elements = present.map(
                (member) =>
                    arrayElementType(checker, member) ?? checker.getAnyType(),
            );
            const element =
                elements.length === 1
                    ? representationOf(checker, elements[0]!, bakedVideos)
                    : { kind: "dynamic" as const };
            return { kind: "array", element, absent };
        }
        case "function": {
            const signatures = callSignatures(checker, type, "present");
            if (signatures.length !== 1) return { kind: "dynamic" };
            const signature = signatures[0]!;
            return {
                kind: "function",
                parameters: signature
                    .getParameters()
                    .map((parameter) =>
                        representationOf(
                            checker,
                            checker.getTypeOfSymbol(parameter),
                            bakedVideos,
                        ),
                    ),
                result: representationOf(
                    checker,
                    signature.getReturnType(),
                    bakedVideos,
                ),
                absent,
            };
        }
        case "object":
            return { kind: "object", absent };
        case "dynamic":
            return { kind: "dynamic" };
    }
}

/**
 * The native handle a value of a type is: an engine object's, a DOM
 * platform object's (`DOM_PLATFORM_HANDLES`), a Web Audio object's
 * (`domAudioHandleKind`; media elements and streams not yet), or a DOM node's retained UI
 * element (`isUiElementHandleType`). An element's class list, style
 * declaration and dataset are its element's handle too: their operations
 * take the element.
 */
function nativeHandleKind(
    type: ts.Type,
    bakedVideos: boolean,
): HandleKind | undefined {
    const engine = engineHandleKind(type);
    if (engine || !type.symbol) return engine;
    // A program declaring a bounded video producer holds the videos
    // generation bakes (`programBakesVideos`), as the entry compiler does.
    if (
        bakedVideos &&
        libraryName(type.symbol) === "HTMLVideoElement" &&
        declaredInDomLibrary(type.symbol)
    )
        return "video";
    // A WebGPU object the engine's device made (`platformHandleKind`).
    const gpu = platformHandleKind(type);
    if (
        gpu === "gpu-device" ||
        gpu === "gpu-texture" ||
        gpu === "gpu-texture-view" ||
        gpu === "gpu-sampler"
    )
        return gpu;
    const platform = DOM_PLATFORM_HANDLES.get(libraryName(type.symbol) ?? "");
    if (platform) return platform;
    // A Web Audio context, node, parameter or buffer.
    const audio = domAudioHandleKind(type);
    if (
        audio === "audio-context" ||
        audio === "audio-node" ||
        audio === "audio-param" ||
        audio === "audio-buffer"
    )
        return audio;
    return isUiElementHandleType(type.symbol) ||
        (declaredInDomLibrary(type.symbol) &&
            ["DOMTokenList", "CSSStyleDeclaration", "DOMStringMap"].includes(
                libraryName(type.symbol) ?? "",
            ))
        ? "ui-element"
        : undefined;
}

/**
 * The engine object a type is: a pinned handle type, a pinned interface
 * extending one (`ArcRotateCamera` is a `Camera`), or an intersection one
 * engine object type of which narrows (`Mesh & { morphTargets?: unknown }`).
 */
/**
 * The one engine object kind a type's present members name, a native
 * handle's (`nativeHandleKind`, a DOM element's included) or a resource
 * value's (`SpriteRenderer | null`, `HTMLElement | null`), if one.
 */
export function presentEngineHandleKind(
    type: ts.Type,
): EngineObjectKind | undefined {
    const kinds = new Set(
        presentMembers(type).map(
            (member) =>
                nativeHandleKind(member, false) ??
                pinnedResourceValueKind(member),
        ),
    );
    const [kind] = kinds;
    return kinds.size === 1 ? kind : undefined;
}

export function engineHandleKind(type: ts.Type): HandleKind | undefined {
    // A union of scene nodes (`Mesh | SceneNode`) is the scene node uniting
    // them (`SCENE_NODE_HANDLES`); a union with another member is none.
    if (type.isUnion()) {
        const kinds = new Set(type.types.map(engineHandleKind));
        const [only] = kinds;
        return kinds.size === 1
            ? only
            : [...kinds].every(
                    (kind) =>
                        kind === "scene-node" ||
                        (kind !== undefined &&
                            SCENE_NODE_HANDLES.includes(kind)),
                )
              ? "scene-node"
              : undefined;
    }
    if (type.isIntersection()) {
        const kinds = new Set(
            type.types.flatMap((each) => engineHandleKind(each) ?? []),
        );
        return kinds.size === 1 ? [...kinds][0] : undefined;
    }
    const own = pinnedHandleKind(type);
    if (own || !declaredIn(type.symbol, "babylon")) return own;
    // The handle kinds of the pinned types it extends, each the nearest.
    const kinds = new Set<HandleKind>();
    inheritsFrom(
        type,
        (candidate) => {
            const kind = pinnedHandleKind(candidate);
            if (kind) kinds.add(kind);
            return false;
        },
        { through: (candidate) => !pinnedHandleKind(candidate) },
    );
    return kinds.size === 1 ? [...kinds][0] : undefined;
}

/** How one present member of a type is held (`representationOf`). */
function heldKind(
    checker: ts.TypeChecker,
    member: ts.Type,
):
    | "number"
    | "string"
    | "boolean"
    | "bigint"
    | "array"
    | "function"
    | "object"
    | "dynamic" {
    const kind = valueKindOf(member);
    switch (kind) {
        case "number":
        case "string":
        case "boolean":
        case "bigint":
            return kind;
        case "object":
            if (checker.isArrayType(member) || checker.isTupleType(member))
                return "array";
            return callSignatures(checker, member, "exact").length > 0 &&
                member.getProperties().length === 0
                ? "function"
                : "object";
        default:
            return "dynamic";
    }
}

/** Whether the class of a layout's objects (or a base) declares an accessor `name`. */
function classAccessor(layout: IrLayout, name: string): boolean {
    for (let cls = layout.class; cls; cls = cls.base)
        if (cls.accessors.has(name)) return true;
    return false;
}

/** The library calls that define or delete properties of their first argument. */
const PROPERTY_DEFINING_INTRINSICS: ReadonlySet<string> = new Set([
    "Object.assign",
    "Object.defineProperty",
    "Object.defineProperties",
    "Object.setPrototypeOf",
    "Object.freeze",
    "Object.seal",
    "Object.preventExtensions",
    "Reflect.set",
    "Reflect.defineProperty",
    "Reflect.deleteProperty",
    "Reflect.setPrototypeOf",
]);

/** The binary operators that take each operand as ToNumber (or ToNumeric) takes it. */
const NUMERIC_OPERATORS: ReadonlySet<string> = new Set([
    "-",
    "*",
    "/",
    "%",
    "**",
    "<<",
    ">>",
    ">>>",
    "&",
    "|",
    "^",
    "<",
    "<=",
    ">",
    ">=",
]);

/**
 * The expressions whose consumer cannot tell undefined from NaN, so a
 * number read that may be undefined (an element past the end, a property
 * an object lacks) can be held as a number, its undefined NaN: an operand
 * of an arithmetic, bitwise or relational operator, of `+` or an equality
 * whose other operand is a number, of unary `-`, `+`, `~` or `!`, a
 * condition, the left of `||`, the value of a compound numeric store, and
 * a store into a number local every read of which is one of these. A view
 * or a conditional in such a place passes it on to its value or its arms.
 */
function lenientNumberReads(
    program: IrProgram,
    checker: ts.TypeChecker,
): ReadonlySet<IrExpression> {
    const operands = new Set<IrExpression>();
    const reads = new Map<IrLocal, IrExpression[]>();
    const stores = new Map<IrLocal, IrExpression[]>();
    const isNumber = (value: IrExpression): boolean =>
        representationOf(checker, value.type).kind === "number";
    // An object read by number keys only (an array, a typed array, a
    // `Record<number, T>`): undefined and NaN both name a key it lacks.
    const numberKeyed = (value: IrExpression): boolean => {
        const type = checker.getNonNullableType(value.type);
        return (
            checker.getIndexInfoOfType(type, ts.IndexKind.Number) !==
                undefined &&
            checker.getIndexInfoOfType(type, ts.IndexKind.String) === undefined
        );
    };
    const absent = (value: IrExpression): boolean => {
        const read = unview(value);
        return (
            read.kind === "constant" &&
            (read.value === null || read.value === undefined)
        );
    };
    const store = (local: IrLocal, value: IrExpression): void => {
        const known = stores.get(local);
        if (known) known.push(value);
        else stores.set(local, [value]);
    };
    for (const fn of program.functions)
        walkFunction(
            fn,
            (value) => {
                switch (value.kind) {
                    case "local": {
                        const known = reads.get(value.local);
                        if (known) known.push(value);
                        else reads.set(value.local, [value]);
                        break;
                    }
                    case "binary":
                        if (NUMERIC_OPERATORS.has(value.operator)) {
                            operands.add(value.left);
                            operands.add(value.right);
                        } else if (
                            value.operator === "+" ||
                            value.operator === "===" ||
                            value.operator === "!==" ||
                            value.operator === "==" ||
                            value.operator === "!="
                        ) {
                            if (isNumber(value.right) && !absent(value.right))
                                operands.add(value.left);
                            if (isNumber(value.left) && !absent(value.left))
                                operands.add(value.right);
                        }
                        break;
                    case "unary":
                        if (
                            value.operator !== "typeof" &&
                            value.operator !== "void"
                        )
                            operands.add(value.operand);
                        break;
                    case "conditional":
                        operands.add(value.test);
                        break;
                    case "element":
                        if (numberKeyed(value.object))
                            operands.add(value.index);
                        break;
                    case "logical":
                        if (value.operator === "||") operands.add(value.left);
                        break;
                    case "update":
                        if (
                            value.target.kind === "element" &&
                            numberKeyed(value.target.object)
                        )
                            operands.add(value.target.index);
                        break;
                    case "assign":
                        if (
                            value.target.kind === "element" &&
                            numberKeyed(value.target.object)
                        )
                            operands.add(value.target.index);
                        if (
                            value.operator !== undefined &&
                            (NUMERIC_OPERATORS.has(value.operator) ||
                                value.operator === "+") &&
                            isNumber(value.value) &&
                            isNumber(value)
                        )
                            operands.add(value.value);
                        else if (
                            value.operator === undefined &&
                            value.target.kind === "local"
                        )
                            store(value.target.local, value.value);
                        break;
                }
            },
            (statement) => {
                if (statement.kind === "if") operands.add(statement.test);
                else if (statement.kind === "loop" && statement.test)
                    operands.add(statement.test);
                else if (statement.kind === "declare" && statement.initializer)
                    store(statement.local, statement.initializer);
            },
        );
    // A number local every read of which takes undefined as NaN takes its
    // stores so; a view or a conditional passes its place on.
    for (let changed = true; changed;) {
        changed = false;
        const add = (value: IrExpression): void => {
            if (operands.has(value)) return;
            operands.add(value);
            changed = true;
        };
        for (const value of [...operands])
            if (value.kind === "view") add(value.value);
            else if (value.kind === "conditional") {
                add(value.then);
                add(value.otherwise);
            }
        for (const [local, values] of stores)
            if (
                representationOf(checker, local.type).kind === "number" &&
                (reads.get(local) ?? []).every((read) => operands.has(read))
            )
                values.forEach(add);
    }
    return operands;
}
