import {
    EmissionMutationObserver,
    emissionTarget,
} from "./emission-transaction.js";
import type { Value, VariableBinding } from "./types.js";

type Input =
    | {
          kind: "scopes";
          value: readonly ReadonlyMap<unknown, VariableBinding>[];
      }
    | { kind: "scope"; value: ReadonlyMap<unknown, VariableBinding> }
    | { kind: "binding"; value: VariableBinding }
    | { kind: "value"; value: Value }
    | { kind: "properties"; value: Readonly<Record<string, Value>> }
    | { kind: "elements"; value: readonly Value[] };

interface Node {
    input: Input;
    target: object;
    children: Set<Node>;
    parents: Set<Node>;
    keys: object[];
    /** A binding's held collections (`heldCollections`), kept until a node they were read from changes. */
    held: readonly Value[] | undefined;
    /**
     * What a kept answer read of this node: a value's own collection fact
     * and record properties; any change of another node read.
     */
    read: { holds: boolean; properties: object | undefined } | undefined;
}

const NO_COLLECTIONS: readonly Value[] = [];

/** Whether a value is a collection: it carries a cardinality or its elements. */
function holdsCollection(value: Value): boolean {
    return Boolean(
        value.collectionCardinality ||
        value.staticElements ||
        value.staticElementsOwner,
    );
}

/** A derived alias and collection index over the live binding graph; writes and rollback update only changed edges. */
export class ScopedValueIndex {
    /** @unjournaled Derived from observed values; mutations and rollback queue edge refreshes. */
    private readonly observer = new EmissionMutationObserver();
    /** @unjournaled Derived reachable graph; disconnected cycles are removed on edge changes. */
    private readonly nodes = new Map<object, Node>();
    /** @unjournaled Derived alias memberships refreshed with their observed owner nodes. */
    private readonly aliases = new Map<object, Set<Value>>();
    private readonly root: Node;

    constructor(scopes: readonly ReadonlyMap<unknown, VariableBinding>[]) {
        this.root = this.node({ kind: "scopes", value: scopes });
    }

    /**
     * The collections a scope binding's value holds: the value itself, then
     * through its record properties in key order, each value once; a
     * collection's elements are its own. Kept until a node read changes.
     */
    public heldCollections(binding: VariableBinding): readonly Value[] {
        this.refresh();
        const node = this.indexed(binding);
        if (node.held) return node.held;
        const collections: Value[] = [];
        const seen = new Set<Value>();
        const visit = (value: Value): void => {
            if (seen.has(value)) return;
            seen.add(value);
            const holds = holdsCollection(value);
            const properties = value.recordProperties;
            this.indexed(value).read = { holds, properties };
            if (holds) collections.push(value);
            if (!properties) return;
            this.indexed(properties).read = { holds: false, properties };
            for (const key in properties)
                if (Object.hasOwn(properties, key)) visit(properties[key]!);
        };
        visit(binding.value);
        node.read = { holds: false, properties: undefined };
        return (node.held = collections.length ? collections : NO_COLLECTIONS);
    }

    private indexed(value: object): Node {
        const node = this.nodes.get(emissionTarget(value));
        if (!node)
            throw new Error("A scope value is outside the scoped value index.");
        return node;
    }

    /**
     * Forget the answers read from `node` and from every node holding it,
     * up to the nodes no answer read.
     */
    private unsettle(node: Node): void {
        const pending = [node];
        for (let current = pending.pop(); current; current = pending.pop()) {
            if (!current.read) continue;
            current.read = undefined;
            current.held = undefined;
            pending.push(...current.parents);
        }
    }

    public matching(keys: readonly (object | undefined)[]): Set<Value> {
        this.refresh();
        const result = new Set<Value>();
        for (const key of keys)
            if (key)
                for (const value of this.aliases.get(key) ?? [])
                    result.add(value);
        return result;
    }

    private node(input: Input): Node {
        const target = this.observer.watch(input.value);
        let node = this.nodes.get(target);
        if (!node) {
            node = {
                input,
                target,
                children: new Set(),
                parents: new Set(),
                keys: [],
                held: undefined,
                read: undefined,
            };
            this.nodes.set(target, node);
            this.update(node, new Set());
        }
        return node;
    }

    private inputs(input: Input): Input[] {
        switch (input.kind) {
            case "scopes":
                return input.value.map((value) => ({ kind: "scope", value }));
            case "scope":
                return [...input.value.values()].map((value) => ({
                    kind: "binding",
                    value,
                }));
            case "binding":
                return [{ kind: "value", value: input.value.value }];
            case "properties":
                return Object.values(input.value).map((value) => ({
                    kind: "value",
                    value,
                }));
            case "elements":
                return input.value.map((value) => ({ kind: "value", value }));
            case "value": {
                const value = input.value;
                return [
                    ...(value.recordProperties
                        ? [
                              {
                                  kind: "properties" as const,
                                  value: value.recordProperties,
                              },
                          ]
                        : []),
                    ...(value.staticElements
                        ? [
                              {
                                  kind: "elements" as const,
                                  value: value.staticElements,
                              },
                          ]
                        : []),
                    ...(value.tupleElements
                        ? [
                              {
                                  kind: "elements" as const,
                                  value: value.tupleElements,
                              },
                          ]
                        : []),
                ];
            }
        }
    }

    private removeKeys(node: Node): void {
        if (node.input.kind !== "value") return;
        for (const key of node.keys) {
            const values = this.aliases.get(key)!;
            values.delete(node.input.value);
            if (!values.size) this.aliases.delete(key);
        }
        node.keys = [];
    }

    private update(node: Node, removed: Set<Node>): void {
        this.removeKeys(node);
        if (node.input.kind === "value") {
            const value = node.input.value;
            node.keys = [
                ...new Set(
                    [
                        value,
                        value.staticElementsOwner,
                        value.staticElements,
                        value.collectionCardinality,
                        value.runtimeElementTemplate,
                        value.recordProperties,
                    ].filter((key) => key !== undefined),
                ),
            ];
            for (const key of node.keys) {
                let values = this.aliases.get(key);
                if (!values) this.aliases.set(key, (values = new Set()));
                values.add(value);
            }
        }
        const next = new Set(
            this.inputs(node.input).map((input) => this.node(input)),
        );
        for (const child of node.children)
            if (!next.has(child)) {
                child.parents.delete(node);
                removed.add(child);
            }
        for (const child of next) child.parents.add(node);
        node.children = next;
        // A value write that leaves its collection fact and record
        // properties as an answer read them changes no answer.
        const { read } = node;
        if (
            read &&
            !(
                node.input.kind === "value" &&
                read.holds === holdsCollection(node.input.value) &&
                read.properties === node.input.value.recordProperties
            )
        )
            this.unsettle(node);
    }

    private refresh(): void {
        if (!this.observer.hasChanges()) return;
        const removed = new Set<Node>();
        for (const target of this.observer.takeChanges()) {
            const node = this.nodes.get(target);
            if (node) this.update(node, removed);
        }
        if (!removed.size) return;
        // Only descendants of removed edges can lose reachability. External
        // parents anchor shared subgraphs; cycles with no live anchor expire.
        const suspects = new Set(removed);
        for (const node of suspects)
            for (const child of node.children) suspects.add(child);
        const retained = new Set(
            [...suspects].filter(
                (node) =>
                    node === this.root ||
                    [...node.parents].some((parent) => !suspects.has(parent)),
            ),
        );
        for (const node of retained)
            for (const child of node.children)
                if (suspects.has(child)) retained.add(child);
        for (const node of suspects) {
            if (retained.has(node)) continue;
            this.removeKeys(node);
            for (const child of node.children) child.parents.delete(node);
            this.nodes.delete(node.target);
            this.observer.unwatch(node.input.value);
        }
    }
}
