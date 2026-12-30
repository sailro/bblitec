import ts from "typescript";
import { isStaticMember } from "../compiler/class-members.js";
import { thisMember } from "../compiler/syntax.js";
import {
    holdsOnly,
    mayBeFunction,
    unionMembers,
} from "../compiler/type-facts.js";
import {
    unview,
    type IrClass,
    type IrExpression,
    type IrLocal,
    type IrPlace,
    type IrProgram,
} from "./model.js";
import { classesByDeclaration } from "./storage-types.js";

/** The library functions that read of an object the property a key they are given names, or that no name of its own does (`constructor`). */
const KEY_READERS: ReadonlySet<string> = new Set([
    "Object.getOwnPropertyDescriptor",
    "Object.getOwnPropertyDescriptors",
    "Reflect.get",
    "Reflect.getOwnPropertyDescriptor",
]);

/** The operators that read no member of an operand and convert none. */
const IDENTITY_OPERATORS: ReadonlySet<string> = new Set([
    "===",
    "!==",
    "instanceof",
]);
const TYPE_OPERATORS: ReadonlySet<string> = new Set(["!", "typeof", "void"]);

/** What every class has of its own, which gives none of its static members: an object's `constructor`, a prototype's, is read by that name. */
const OWN_MEMBERS: ReadonlySet<string> = new Set([
    "constructor",
    "length",
    "name",
    "prototype",
]);

/** A class and those it extends. */
function lineage(cls: IrClass): readonly IrClass[] {
    return cls.base ? [cls, ...lineage(cls.base)] : [cls];
}

/** Whether a value of a type may be a class. */
const mayBeClass = (type: ts.Type): boolean =>
    mayBeFunction(type) ||
    unionMembers(type).some(
        (member) => member.getConstructSignatures().length > 0,
    );

/**
 * How a program reaches the static members of its classes beside the names
 * the front end resolved: through a class held as a value, by the class
 * itself, a static method's `this` or an instance's `constructor`. A class
 * held gives every member it has or inherits, which the library, the
 * platform or a conversion may read, but where the expression reading it
 * takes a named member of it alone, or none. It is given each expression of
 * the program, one before its operands.
 */
export class StaticAccess {
    /** The classes read other than as a static call's receiver, an instance's `constructor` aside. */
    public readonly read = new Set<IrClass>();
    /** The classes any member of which may be read. */
    private readonly held = new Set<IrClass>();
    /** The members read by a name, of the classes the value may be. */
    private readonly named = new Map<string, Set<IrClass>>();
    /** The reads of a class whose use is known. */
    private readonly followed = new Set<IrExpression>();
    private readonly receivers = new Set<IrExpression>();
    private readonly classes: ReadonlyMap<ts.Node, IrClass>;

    public constructor(private readonly program: IrProgram) {
        this.classes = classesByDeclaration(program);
    }

    public visit(value: IrExpression): void {
        if (this.classes.size === 0) return;
        const classes = this.classesOf(value);
        if (classes) {
            const instance = value.kind !== "class" && value.kind !== "this";
            for (const cls of classes) {
                if (!instance && !this.receivers.has(value)) this.read.add(cls);
                if (!this.followed.has(value)) this.held.add(cls);
            }
        }
        this.follow(value);
    }

    /** The static members the program may reach through a class held as a value. */
    public given(): ReadonlySet<IrLocal> {
        const given = new Set<IrLocal>();
        for (const held of this.held)
            for (const cls of lineage(held))
                for (const local of cls.statics.values()) given.add(local);
        for (const [name, classes] of this.named)
            for (const held of classes)
                for (const cls of lineage(held)) {
                    const local = cls.statics.get(name);
                    if (local) given.add(local);
                }
        return given;
    }

    /** The classes an expression may read as a value; undefined for one that reads none itself. */
    private classesOf(value: IrExpression): Iterable<IrClass> | undefined {
        switch (value.kind) {
            case "class":
                return [value.class];
            case "this": {
                // A static method's own is the class it is called on.
                const member = thisMember(value.node);
                const owner =
                    member &&
                    ts.isClassElement(member) &&
                    isStaticMember(member)
                        ? this.classes.get(member.parent)
                        : undefined;
                return (
                    owner &&
                    this.program.classes.filter((cls) =>
                        lineage(cls).includes(owner),
                    )
                );
            }
            case "property":
                return value.name === "constructor"
                    ? this.program.classes
                    : undefined;
            case "element": {
                const { index } = value;
                const reads =
                    index.kind === "constant"
                        ? index.value === "constructor"
                        : !holdsOnly(index.type, ["number"]) &&
                          mayBeClass(value.type);
                return reads ? this.program.classes : undefined;
            }
            case "call":
                return value.callee.kind === "intrinsic" &&
                    KEY_READERS.has(value.callee.name)
                    ? this.program.classes
                    : undefined;
            default:
                return undefined;
        }
    }

    /** Records which of its operands an expression reads no member of, or a named one. */
    private follow(value: IrExpression): void {
        switch (value.kind) {
            case "property":
            case "element":
            case "private":
                this.followMember(value);
                break;
            case "assign":
            case "update":
            case "delete":
                this.followMember(value.target);
                break;
            case "binary":
                if (!IDENTITY_OPERATORS.has(value.operator)) break;
                this.followed.add(unview(value.left));
                this.followed.add(unview(value.right));
                break;
            case "unary":
                if (TYPE_OPERATORS.has(value.operator))
                    this.followed.add(unview(value.operand));
                break;
            case "construct":
                this.followed.add(unview(value.target));
                break;
            case "call": {
                const { callee } = value;
                if (callee.kind === "function" && callee.receiver) {
                    this.receivers.add(callee.receiver);
                    this.followed.add(callee.receiver);
                } else if (callee.kind === "method")
                    this.followMember({
                        kind: "property",
                        object: callee.receiver,
                        name: callee.name,
                    });
                break;
            }
        }
    }

    /** Records the member a place names of a class; one the classes do not have (`valueOf`) may give the class itself. */
    private followMember(place: IrPlace | IrExpression): void {
        if (place.kind === "private") {
            this.followed.add(unview(place.object));
            return;
        }
        if (place.kind !== "property" && place.kind !== "element") return;
        const name =
            place.kind === "property"
                ? place.name
                : place.index.kind === "constant"
                  ? String(place.index.value)
                  : undefined;
        const object = unview(place.object);
        const classes = this.classesOf(object);
        if (name === undefined || !classes) return;
        const having = [...classes].filter((cls) =>
            lineage(cls).some((each) => each.statics.has(name)),
        );
        if (having.length === 0 && !OWN_MEMBERS.has(name)) return;
        this.followed.add(object);
        const known = this.named.get(name);
        if (!known) this.named.set(name, new Set(having));
        else for (const cls of having) known.add(cls);
    }
}
