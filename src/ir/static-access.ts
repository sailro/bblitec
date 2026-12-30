import ts from "typescript";
import { isStaticMember } from "../compiler/class-members.js";
import { thisMember } from "../compiler/syntax.js";
import { holdsOnly, mayBeFunction } from "../compiler/type-facts.js";
import type { IrClass, IrExpression, IrLocal, IrProgram } from "./model.js";
import { classesByDeclaration } from "./storage-types.js";

/** The library functions that read a property of an object by a key they are given, or every one. */
const PROPERTY_READERS: ReadonlySet<string> = new Set([
    "Object.getOwnPropertyDescriptor",
    "Object.getOwnPropertyDescriptors",
    "Reflect.get",
    "Reflect.getOwnPropertyDescriptor",
]);

/**
 * How a program reaches the static members of its classes beside the names
 * the front end resolved: through a class held as a value. It is given each
 * expression of the program, a call before its receiver.
 */
export class StaticAccess {
    /** The classes read as a value, other than as a static call's receiver. */
    public readonly held = new Set<IrClass>();
    private readonly receivers = new Set<IrExpression>();
    /** The names a member access or a method call reads. */
    private readonly named = new Set<string>();
    /** Whether a key only the run knows may read any of them. */
    private keyed = false;
    private readonly classes: ReadonlyMap<ts.Node, IrClass>;

    public constructor(private readonly program: IrProgram) {
        this.classes = classesByDeclaration(program);
    }

    public visit(value: IrExpression): void {
        switch (value.kind) {
            case "class":
                if (!this.receivers.has(value)) this.held.add(value.class);
                break;
            case "this": {
                // A static method's own is the class it is called on.
                const member =
                    this.receivers.has(value) || this.classes.size === 0
                        ? undefined
                        : thisMember(value.node);
                const owner =
                    member &&
                    ts.isClassElement(member) &&
                    isStaticMember(member)
                        ? this.classes.get(member.parent)
                        : undefined;
                if (owner) this.held.add(owner);
                break;
            }
            case "property":
                this.named.add(value.name);
                break;
            case "element":
                if (
                    value.index.kind === "constant" &&
                    typeof value.index.value === "string"
                )
                    this.named.add(value.index.value);
                else
                    this.keyed ||=
                        !holdsOnly(value.index.type, ["number"]) &&
                        mayBeFunction(value.type);
                break;
            case "call": {
                const { callee } = value;
                if (callee.kind === "function" && callee.receiver)
                    this.receivers.add(callee.receiver);
                else if (callee.kind === "method") this.named.add(callee.name);
                this.keyed ||=
                    callee.kind === "keyed-method" ||
                    (callee.kind === "intrinsic" &&
                        PROPERTY_READERS.has(callee.name));
                break;
            }
        }
    }

    /** The static members a read or a call of a class held as a value may give. */
    public given(): ReadonlySet<IrLocal> {
        const given = new Set<IrLocal>();
        const take = (cls: IrClass | undefined): void => {
            if (!cls) return;
            for (const [name, local] of cls.statics)
                if (this.keyed || this.named.has(name)) given.add(local);
            take(cls.base);
        };
        // An instance's `constructor` is its class.
        const held =
            this.keyed || this.named.has("constructor")
                ? this.program.classes
                : this.held;
        for (const cls of held) take(cls);
        return given;
    }
}
