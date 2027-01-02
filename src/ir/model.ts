import ts from "typescript";
import type { HandleKind } from "../compiler/data-types/handle-kinds.js";
import type { ResourceKind } from "../compiler/data-types/handles.js";
import { babylonPackages } from "../compiler/symbols.js";
import { PINNED_SUBPATH_OPERATIONS } from "../engine-operations.js";

/**
 * The typed IR the compiler lowers a program to. It records what the
 * program does, never how a value is stored: storage is decided for the
 * whole program afterwards (`src/ir/storage.ts`) and spelled by emission.
 *
 * The IR is structured, as the source is: statements nest in blocks, and
 * loops, labels, `switch`, `try`/`finally` keep their JavaScript meaning,
 * so emission spells them as structured C++.
 */
export interface IrProgram {
    /** The entry module's top level, run once, as a function with no parameters. */
    readonly entry: IrFunction;
    /** The program modules the entry runs, in run order: their top levels lower into `entry`. */
    readonly modules: readonly ts.SourceFile[];
    /**
     * The host page's classic startup scripts (`PageStartupScript`), in
     * page order: each one's top level, as a function with no parameters
     * the page runs at the script's parser position.
     */
    readonly startup: readonly IrFunction[];
    /**
     * Every function and method the program defines, the entry included.
     * The engine stage removes those only a browser handler it erased
     * reached (`src/ir/engine.ts`).
     */
    functions: readonly IrFunction[];
    readonly classes: readonly IrClass[];
    /** Every object layout a creation site defines: literals, classes, closures' environments. */
    layouts: IrLayout[];
    /**
     * The browser expressions the frontend lowered to nothing (an erased
     * browser helper's call, its result's method calls), which the
     * adaptations count.
     */
    readonly erasedBrowser: readonly ts.Node[];
    /**
     * The host page's inline module script (`PageLoader`), which runs
     * first: its top level, the entry's first statement, as a block whose
     * entry import is an expression statement of `undefined` at
     * `entryImport`. The engine stage settles the script's conditions and
     * removes it, where generation reaches it unconditionally.
     */
    readonly loader?: {
        readonly body: IrBlock;
        readonly entryImport: ts.Node;
    };
}

/**
 * The fields an object created at one site holds, in creation order. An
 * object keeps its creation site's layout for its whole life: a static type
 * is a view of the layouts that reach it, never a layout of its own.
 */
export interface IrLayout {
    readonly id: number;
    readonly site: ts.Node;
    readonly kind: "literal" | "class";
    readonly fields: IrField[];
    /** The class whose instances take this layout. */
    readonly class?: IrClass;
    /** The type plain data is read as, which no literal makes: the storage analysis states its struct. */
    readonly data?: ts.Type;
}

export interface IrField {
    readonly name: string;
    /** The type the program declares or infers for the field at its creation site. */
    readonly type: ts.Type;
}

const GETTER_FIELD = "get ";

/**
 * The field of a literal standing for a proxy holding the object it is a
 * proxy of (`spellLiteralProxies`).
 */
export const PROXIED_FIELD = "proxied object";

/** The property `Symbol.iterator` names, as the run time spells it. */
export const ITERATOR_FIELD = "@@iterator";

/** The name a property has as a field: the checker names `Symbol.iterator`'s after the symbol (`__@iterator@12`). */
export function fieldNameOf(property: string): string {
    return property.startsWith("__@iterator@") ? ITERATOR_FIELD : property;
}

/** Whether the checker names a property after a symbol. */
export function isSymbolKey(property: string): boolean {
    return property.startsWith("__@");
}

/** Whether the checker names a property after a symbol the program makes (`[brand]`): only the run time knows its key. */
export function isProgramSymbolKey(property: string): boolean {
    return isSymbolKey(property) && fieldNameOf(property) === property;
}

/** Whether a field is no string key of the object: its slot alone tells whether the object has it. */
export function isHiddenField(name: string): boolean {
    return (
        name === PROXIED_FIELD ||
        name === ITERATOR_FIELD ||
        getterProperty(name) !== undefined
    );
}

/**
 * The field of a literal's layout holding, as a function, its getter of
 * property `name` (`callLiteralMembers`): the property's own field is
 * never set.
 */
export function getterField(name: string): string {
    return `${GETTER_FIELD}${name}`;
}

/** The fields of a literal its members after the one at `index` set, whatever that one gives them. */
export function fieldsSetAfter(
    literal: IrExpression & { kind: "object-members" },
    index: number,
): ReadonlySet<string> {
    return new Set(
        literal.members
            .slice(index + 1)
            .flatMap((member) =>
                member.kind === "field"
                    ? [literal.layout.fields[member.field]!.name]
                    : [],
            ),
    );
}

/** A literal's member that copies the properties of an object. */
export type IrCopy = Extract<IrObjectMember, { kind: "spread" | "rest" }>;

export function isCopy(member: IrObjectMember): member is IrCopy {
    return member.kind === "spread" || member.kind === "rest";
}

/** Whether `member` leaves the property the layout field `field` holds, or its getter, out of what it copies. */
export function leavesOut(member: IrCopy, field: string): boolean {
    return (
        member.kind === "rest" &&
        member.excluded.includes(getterProperty(field) ?? field)
    );
}

/** The property the getter field `field` runs for; undefined for another field. */
export function getterProperty(field: string): string | undefined {
    return field.startsWith(GETTER_FIELD)
        ? field.slice(GETTER_FIELD.length)
        : undefined;
}

/** Whether a literal holds the getter of property `name` as a function. */
export function hasGetterField(layout: IrLayout, name: string): boolean {
    return layout.fields.some((field) => field.name === getterField(name));
}

/** Whether a literal has a field that is no property of the object. */
export function hasHiddenField(layout: IrLayout): boolean {
    return layout.fields.some((field) => isHiddenField(field.name));
}

export interface IrClass {
    readonly id: number;
    readonly name: string;
    readonly declaration: ts.ClassLikeDeclaration;
    readonly base?: IrClass;
    /**
     * The library class the class extends at the root of its chain
     * (`Error` in `class Failure extends Error`): its instances are that
     * library object too, built by `super-library`.
     */
    readonly libraryBase?: string;
    readonly layout: IrLayout;
    readonly construct?: IrFunction;
    readonly methods: ReadonlyMap<string, IrFunction>;
    /**
     * The instance accessors the class declares, by key: a read of the
     * property on an instance runs `get` and a store runs `set`, its
     * `this` the instance (a base class's accessors are the base's).
     */
    readonly accessors: ReadonlyMap<string, IrAccessor>;
    readonly statics: ReadonlyMap<string, IrLocal>;
    /** The private names (`#x`) the class declares, in declaration order. */
    readonly privates: readonly IrPrivateName[];
    /**
     * The methods whose key the class's declaration computes
     * (`[Symbol.iterator]() {}`, `[name]() {}`), in declaration order:
     * `key` is a local the declaring function sets, where the class is
     * declared, before any static initializer runs.
     */
    readonly keyedMethods: readonly IrKeyedMethod[];
}

/** The method a class's instances run for `name`: their class's or the nearest base's. */
export function classMethod(
    cls: IrClass | undefined,
    name: string,
): IrFunction | undefined {
    for (let current = cls; current; current = current.base) {
        const method = current.methods.get(name);
        if (method) return method;
    }
    return undefined;
}

/** Whether `cls` is `base` or a class extending it. */
export function extendsClass(cls: IrClass | undefined, base: IrClass): boolean {
    for (let up = cls; up; up = up.base) if (up === base) return true;
    return false;
}

/**
 * The method an instance of `cls` runs for `name` wherever it is called:
 * its class's (`classMethod`), where no class extending it, nor an
 * instance's field or accessor, runs another for the name; undefined
 * otherwise.
 */
export function soleClassMethod(
    cls: IrClass | undefined,
    name: string,
    classes: readonly IrClass[],
): IrFunction | undefined {
    const method = classMethod(cls, name);
    if (!method) return undefined;
    for (const other of classes)
        for (let up: IrClass | undefined = other; up; up = up.base)
            if (
                up === cls &&
                (classMethod(other, name) !== method ||
                    other.accessors.has(name) ||
                    other.layout.fields.some((field) => field.name === name))
            )
                return undefined;
    return method;
}

/** A method of a key its class's declaration computes. */
export interface IrKeyedMethod {
    readonly key: IrLocal;
    readonly function: IrFunction;
    /** Whether the class itself holds it rather than its instances' prototype. */
    readonly static: boolean;
}

/**
 * A class's private name (`#x`): an identity of its own, never a string
 * key (no key, `in`, spread or JSON sees it). An object has it once its
 * class's constructor has defined it (a static one: the class itself);
 * reading, writing or calling it on another value throws a TypeError.
 */
export interface IrPrivateName {
    readonly class: IrClass;
    /** The name as written (`#x`), for spelling only: two classes' `#x` are two names. */
    readonly name: string;
    /** Whether the class itself holds it rather than its instances. */
    readonly static: boolean;
    /**
     * What it names: a field (an instance's is defined by the first store
     * to it in the class's constructor, its initializer's place; a static
     * one by its store where the class is declared), a method, or an
     * accessor; a method or accessor's `this` is the object it is reached
     * through.
     */
    readonly member:
        | { readonly kind: "field" }
        | { readonly kind: "method"; readonly function: IrFunction }
        | ({ readonly kind: "accessor" } & IrAccessor);
}

/** The getter and setter of one accessor property; either may be absent. */
export interface IrAccessor {
    readonly get?: IrFunction;
    readonly set?: IrFunction;
}

export interface IrFunction {
    readonly id: number;
    /** The source name, for spelling; unique names are emission's. */
    readonly name: string;
    readonly declaration: ts.Node;
    readonly parameters: IrParameter[];
    /** Every local the body declares, parameters excluded. */
    readonly locals: IrLocal[];
    /** The enclosing functions' locals the body reads or writes. */
    readonly captures: IrLocal[];
    readonly body: IrBlock;
    /**
     * The type a call yields. The engine stage (`src/ir/engine.ts`) makes
     * a settled entry wrapper's the type its promise held.
     */
    returnType: ts.Type;
    /**
     * An `async` function: its call returns a promise. The engine stage
     * clears it for an entry wrapper whose awaits it settles at generation.
     */
    async: boolean;
    /**
     * A generator (`function*`): a call runs nothing yet and returns an
     * iterator whose `next()` runs the body to its next `yield`.
     */
    readonly generator: boolean;
    /** The class whose method or constructor this is: `this` is its instance. */
    readonly owner?: IrClass;
}

export interface IrParameter {
    readonly local: IrLocal;
    readonly initializer?: IrExpression;
    readonly rest: boolean;
}

/** A named storage location: a parameter, a variable, a catch binding, a loop variable. */
export interface IrLocal {
    readonly id: number;
    readonly name: string;
    readonly type: ts.Type;
    readonly declaration: ts.Node;
    /** The function that declares it. */
    readonly function: IrFunction;
    /** Whether a function other than its declaring one reads or writes it. */
    captured: boolean;
    /** Whether anything assigns it after its declaration. */
    reassigned: boolean;
}

export interface IrBlock {
    readonly statements: IrStatement[];
}

export type IrStatement =
    | { readonly kind: "expression"; readonly value: IrExpression }
    | {
          readonly kind: "declare";
          readonly local: IrLocal;
          readonly initializer?: IrExpression;
      }
    | { readonly kind: "block"; readonly body: IrBlock }
    | {
          readonly kind: "if";
          readonly test: IrExpression;
          readonly then: IrBlock;
          readonly otherwise?: IrBlock;
      }
    | {
          readonly kind: "loop";
          /** Evaluated before each iteration (`while`, `for`), or after it (`do`). */
          readonly test?: IrExpression;
          readonly testAfter: boolean;
          readonly update?: IrExpression;
          readonly body: IrBlock;
          readonly label?: string;
      }
    | {
          readonly kind: "for-of";
          readonly local: IrLocal;
          readonly iterable: IrExpression;
          readonly body: IrBlock;
          readonly label?: string;
          /**
           * `for await`: the iterable's async iterator (else its sync one,
           * each value awaited), each step's result awaited.
           */
          readonly await: boolean;
          /** Whether it passes over the holes of the array it iterates (`flat`). */
          readonly skipsHoles?: true;
      }
    | {
          readonly kind: "for-in";
          readonly local: IrLocal;
          readonly object: IrExpression;
          readonly body: IrBlock;
          readonly label?: string;
      }
    | {
          readonly kind: "switch";
          readonly discriminant: IrExpression;
          readonly cases: readonly {
              /** Undefined for `default`. */
              readonly test?: IrExpression;
              readonly body: IrBlock;
          }[];
          readonly label?: string;
      }
    | {
          readonly kind: "labeled";
          readonly label: string;
          readonly body: IrBlock;
      }
    | { readonly kind: "break" | "continue"; readonly label?: string }
    | { readonly kind: "return"; readonly value?: IrExpression }
    | { readonly kind: "throw"; readonly value: IrExpression }
    | {
          readonly kind: "try";
          readonly body: IrBlock;
          readonly catchLocal?: IrLocal;
          readonly handler?: IrBlock;
          readonly finalizer?: IrBlock;
      };

/** Where an assignment stores. */
export type IrPlace =
    | { readonly kind: "local"; readonly local: IrLocal }
    | {
          readonly kind: "property";
          readonly object: IrExpression;
          readonly name: string;
      }
    | {
          readonly kind: "element";
          readonly object: IrExpression;
          readonly index: IrExpression;
      }
    | { readonly kind: "static"; readonly local: IrLocal }
    /** `object.#x`: a private field's store, or a private accessor's setter run on `object`. */
    | {
          readonly kind: "private";
          readonly object: IrExpression;
          readonly name: IrPrivateName;
      };

export type IrUnaryOperator = "-" | "+" | "!" | "~" | "typeof" | "void";
export type IrBinaryOperator =
    | "+"
    | "-"
    | "*"
    | "/"
    | "%"
    | "**"
    | "<<"
    | ">>"
    | ">>>"
    | "&"
    | "|"
    | "^"
    | "=="
    | "!="
    | "==="
    | "!=="
    | "<"
    | "<="
    | ">"
    | ">="
    | "in"
    | "instanceof";
export type IrLogicalOperator = "&&" | "||" | "??";

/** What a call calls. */
export type IrCallee =
    /**
     * A function the program defines, called by name. `receiver` is the
     * `this` the call passes: the class a static method is called on
     * (`class(C)` in `C.m()`); none passes undefined.
     */
    | {
          readonly kind: "function";
          readonly function: IrFunction;
          readonly receiver?: IrExpression;
      }
    /**
     * `o[key](...)` with a key only the run time knows: the method the key
     * names on `receiver`, called on it.
     */
    | {
          readonly kind: "keyed-method";
          readonly receiver: IrExpression;
          readonly key: IrExpression;
          /** Whether the receiver link is `?.`: see `optional-chain`. */
          readonly optional: boolean;
      }
    /**
     * `receiver.#m(...)`: the private method `name` (or the function a
     * private field or getter holds) called on `receiver`.
     */
    | {
          readonly kind: "private";
          readonly receiver: IrExpression;
          readonly name: IrPrivateName;
          /** Whether the receiver link is `?.`: see `optional-chain`. */
          readonly optional: boolean;
      }
    /**
     * `super(...)` in a class whose root base is a library class
     * (`IrClass.libraryBase`): that constructor run on `this`.
     */
    | { readonly kind: "super-library"; readonly name: string }
    /** A method of a value: the receiver's own or its class's. */
    | {
          readonly kind: "method";
          readonly receiver: IrExpression;
          readonly name: string;
          /** Whether the receiver link is `?.` (`o?.m()`): see `optional-chain`. */
          readonly optional: boolean;
      }
    /** A function value. */
    | { readonly kind: "value"; readonly value: IrExpression }
    /** A library or platform operation (`Math.floor`, `console.log`, `Array.prototype.push`), by its qualified name. */
    | {
          readonly kind: "intrinsic";
          readonly name: string;
          readonly receiver?: IrExpression;
          /** Whether the receiver link is `?.` (`xs?.push(v)`): see `optional-chain`. */
          readonly optional: boolean;
      }
    /** The base class's constructor, from a derived constructor. */
    | { readonly kind: "super"; readonly class: IrClass }
    /**
     * `super.name(...)` in a method or constructor: the method `name` of
     * `class` (the calling member's class's base) or of the nearest class
     * it extends that has one, called on `receiver`, the caller's `this`.
     */
    | {
          readonly kind: "super-method";
          readonly class: IrClass;
          readonly name: string;
          readonly receiver: IrExpression;
      };

interface IrNode {
    /** The source this expression lowers. */
    readonly node: ts.Node;
    /** The checker's type of the expression's value. */
    readonly type: ts.Type;
}

export type IrExpression = IrNode &
    (
        | {
              readonly kind: "constant";
              readonly value:
                  number | string | boolean | bigint | null | undefined;
          }
        | { readonly kind: "local"; readonly local: IrLocal }
        /**
         * The function's `this`: in a class's method or constructor its
         * instance; in another function other than an arrow, the receiver
         * its call passes (`o` in `o.m()`, undefined in a plain call).
         */
        | { readonly kind: "this" }
        /**
         * A library or platform global, or a static member of one, read as
         * a value, by its qualified name: `Error` in `e instanceof Error`,
         * `Number` in `xs.map(Number)`, `Number.isFinite`, `Object.prototype`.
         */
        | {
              readonly kind: "global";
              readonly name: string;
              /**
               * A Window read through its supported own properties, or passed
               * as a DOM EventTarget. The latter requires an application realm
               * when there is no scene engine.
               */
              readonly windowUse?: "properties" | "event-target";
          }
        /**
         * A program class read as a value, its constructor: `C` in
         * `x instanceof C` or `const K = C`, `this` in a static initializer.
         */
        | { readonly kind: "class"; readonly class: IrClass }
        | {
              readonly kind: "property";
              readonly object: IrExpression;
              readonly name: string;
              /** Whether the link is `o?.name`: see `optional-chain`. */
              readonly optional: boolean;
              /** Whether the object is known to hold no getter field of the name (`getterField`). */
              readonly withoutGetter?: true;
          }
        | {
              readonly kind: "element";
              readonly object: IrExpression;
              readonly index: IrExpression;
              /** Whether the link is `o?.[index]`: see `optional-chain`. */
              readonly optional: boolean;
          }
        | {
              readonly kind: "call";
              readonly callee: IrCallee;
              readonly arguments: readonly IrArgument[];
              /**
               * Whether the call is `?.()` (`f?.()`, `o.m?.()`): it tests the
               * function it calls (a method callee's method value): see
               * `optional-chain`.
               */
              readonly optional: boolean;
          }
        /**
         * The end of an optional chain (`a?.b.c`, `o?.m()`, `f?.()`): where an
         * optional link of `value` finds what it tests null or undefined
         * (the object of a property or element, a method's receiver, a
         * `?.()` call's function), the whole chain is undefined and the
         * links after it, their arguments and keys included, do not run.
         * The links are `value` and, down its spine, each link's object,
         * receiver or callee value, through `view`; a nested
         * `optional-chain` (a parenthesized chain) is a chain of its own.
         */
        | { readonly kind: "optional-chain"; readonly value: IrExpression }
        /**
         * A read of a global no realm provides (`declare const X` with
         * nothing behind it): a ReferenceError.
         */
        | { readonly kind: "unbound"; readonly name: string }
        /**
         * `import(specifier)`: a promise of the module's namespace, the module
         * evaluated first. Kept through lowering, so generation can decide it
         * (a branch it prunes, a module the engine reach reads).
         */
        | { readonly kind: "dynamic-import"; readonly specifier: IrExpression }
        /** `/pattern/flags`: a new RegExp object each evaluation. */
        | {
              readonly kind: "regexp";
              readonly pattern: string;
              readonly flags: string;
          }
        /**
         * `new target(...)` where `target` is a constructor held in a value
         * (`const Kind = Int16Array; new Kind(4)`), a program class's or a
         * library one's.
         */
        | {
              readonly kind: "construct";
              readonly target: IrExpression;
              readonly arguments: readonly IrArgument[];
          }
        /**
         * `tag`a${x}b``: calls `callee` with the site's strings array (one frozen
         * array per site, the same each evaluation) and then `values`.
         */
        | {
              readonly kind: "tagged-template";
              readonly callee: IrCallee;
              readonly strings: readonly string[];
              readonly values: readonly IrExpression[];
          }
        /**
         * `yield value` (`yield* value` when `delegate`) in a generator: its
         * value is what the iterator's next `next(v)` passes in.
         */
        | {
              readonly kind: "yield";
              readonly value?: IrExpression;
              readonly delegate: boolean;
          }
        /**
         * `super.name` read in a method or constructor: the property `name`
         * of `class`'s prototype chain (a method, or an accessor run on
         * `receiver`, the caller's `this`).
         */
        | {
              readonly kind: "super-property";
              readonly class: IrClass;
              readonly name: string;
              readonly receiver: IrExpression;
          }
        /** `#x in object`: whether `object` has the private name (no TypeError for another value). */
        | {
              readonly kind: "has-private";
              readonly name: IrPrivateName;
              readonly object: IrExpression;
          }
        /**
         * `object.#x`: the private name's value on `object`: a field's, a
         * method's function, a getter's result run on `object`.
         */
        | {
              readonly kind: "private";
              readonly object: IrExpression;
              readonly name: IrPrivateName;
              /** Whether the link is `object?.#x`: see `optional-chain`. */
              readonly optional: boolean;
          }
        | {
              readonly kind: "new";
              readonly class: IrClass;
              readonly arguments: readonly IrArgument[];
          }
        /** A library or platform construction (`new Map()`, `new Error(m)`), by its constructor's name. */
        | {
              readonly kind: "new-intrinsic";
              readonly name: string;
              readonly arguments: readonly IrArgument[];
          }
        | {
              readonly kind: "object";
              readonly layout: IrLayout;
              /** One value per layout field, in the layout's order. */
              readonly fields: readonly IrExpression[];
          }
        /**
         * An object literal with spreads or accessors (`{ a, ...o, get b() {} }`):
         * one new object whose members are set in source order, a later
         * member overwriting a key an earlier one set. `layout.fields` are
         * the properties the literal's type names; the object holds those
         * its members set or its spreads copy.
         */
        | {
              readonly kind: "object-members";
              readonly layout: IrLayout;
              readonly members: readonly IrObjectMember[];
          }
        /**
         * The values array destructuring takes off a value that is not
         * statically an array or a tuple (`const [a, , b, ...rest] =
         * parsed`), as a new array: `value`'s iterator (a TypeError for a
         * value that is not iterable: a string iterates its code points, a
         * Map or Set its entries, an iterator its values) stepped `count`
         * times or until done, then, with `rest`, to its end; without it,
         * closed if not done (IteratorClose). The pattern's elements are
         * element reads of it (undefined past its end), its rest
         * `slice(count)`. The frontend refuses a pattern whose defaults or
         * targets would run between the iterator's steps.
         */
        | {
              readonly kind: "iterated";
              readonly value: IrExpression;
              readonly count: number;
              readonly rest: boolean;
          }
        /**
         * `delete o.k`, `delete o[k]`: removes the object's own property
         * (a TypeError where it cannot, in strict code); its value is true.
         */
        | {
              readonly kind: "delete";
              readonly target: Extract<
                  IrPlace,
                  { kind: "property" | "element" }
              >;
          }
        | {
              readonly kind: "array";
              readonly elements: readonly IrArgument[];
              /** The type of an array the compiler makes, which its node is not the literal of. */
              readonly made?: ts.Type;
          }
        | { readonly kind: "closure"; readonly function: IrFunction }
        | {
              readonly kind: "unary";
              readonly operator: IrUnaryOperator;
              readonly operand: IrExpression;
          }
        | {
              readonly kind: "binary";
              readonly operator: IrBinaryOperator;
              readonly left: IrExpression;
              readonly right: IrExpression;
          }
        | {
              readonly kind: "logical";
              readonly operator: IrLogicalOperator;
              readonly left: IrExpression;
              readonly right: IrExpression;
          }
        | {
              readonly kind: "conditional";
              readonly test: IrExpression;
              readonly then: IrExpression;
              readonly otherwise: IrExpression;
          }
        | {
              readonly kind: "assign";
              readonly target: IrPlace;
              /** A compound assignment's operator (`+=` is `+`). */
              readonly operator?: IrBinaryOperator | IrLogicalOperator;
              readonly value: IrExpression;
              /**
               * A field declaration's first, undefined value, which the
               * constructor stores over before it runs code a read of the
               * field could be in (`storedFirst`): it defines the
               * property, and no read sees its value.
               */
              readonly overwritten?: true;
          }
        | {
              readonly kind: "update";
              readonly target: IrPlace;
              readonly operator: "++" | "--";
              readonly prefix: boolean;
          }
        | {
              readonly kind: "template";
              /** `strings.length === values.length + 1`. */
              readonly strings: readonly string[];
              readonly values: readonly IrExpression[];
          }
        | { readonly kind: "await"; readonly value: IrExpression }
        /** A static type the program asserts (`as`, `!`): no run-time effect, a different view. */
        | { readonly kind: "view"; readonly value: IrExpression }
        | {
              readonly kind: "sequence";
              readonly expressions: readonly IrExpression[];
          }
    );

/**
 * How emission holds a value, decided for the whole program
 * (`src/ir/storage.ts`). `object` holds a reference to one shaped
 * object; `dynamic` holds any JavaScript value, where the type mixes
 * kinds one native value cannot hold.
 */
export type IrRepresentation =
    | { readonly kind: "number" | "string" | "boolean" | "bigint" | "void" }
    | {
          readonly kind: "object";
          /** Whether the value may also be `null` or `undefined`. */
          readonly absent: "none" | "null" | "undefined" | "both";
      }
    | {
          readonly kind: "array";
          /** Resolved to find a type that holds itself, which is dynamic (`representationOf`). */
          readonly element: IrRepresentation;
          readonly absent: "none" | "null" | "undefined" | "both";
      }
    | {
          readonly kind: "function";
          /** Resolved as an array's `element` is. */
          readonly parameters: readonly IrRepresentation[];
          readonly result: IrRepresentation;
          readonly absent: "none" | "null" | "undefined" | "both";
      }
    /**
     * An engine object the native runtime holds (the engine, a scene, a
     * mesh, a camera): its handle kind (`HandleKind`, spelled by
     * `handleCppType`). Storage gives it to a value of a pinned engine
     * type (`pinnedHandleKind`).
     */
    | {
          readonly kind: "handle";
          readonly handle: HandleKind;
          readonly absent: "none" | "null" | "undefined" | "both";
      }
    /**
     * A resource value the native runtime holds as one type (a sprite
     * renderer, an animation manager, a gizmo: `resourceValueCppType`).
     * Storage gives it to a value of the pinned type its kind names
     * (`pinnedResourceValueKind`).
     */
    | {
          readonly kind: "resource";
          readonly resource: ResourceKind;
          readonly absent: "none" | "null" | "undefined" | "both";
      }
    /**
     * An object literal storage holds natively: a struct of
     * its group's fields (`IrStorage.nativeStructs`), by reference; null
     * where it may be absent (one absent kind).
     */
    | {
          readonly kind: "struct";
          readonly id: number;
          readonly absent: "none" | "null" | "undefined";
      }
    /** An array storage holds natively: a typed array of its elements. */
    | {
          readonly kind: "typed-array";
          readonly element: IrRepresentation;
      }
    /** A closure storage holds natively: the cells of the program's function at index `function`, called directly. */
    | {
          readonly kind: "closure";
          readonly function: number;
      }
    /** A place holding several native closures sharing one unified C++ signature (`bbl::js::FunctionRef<R(Args...)>`). */
    | {
          readonly kind: "function-ref";
          readonly id: number;
          readonly parameters: readonly IrRepresentation[];
          readonly result: IrRepresentation;
      }
    /**
     * A number, string, boolean or BigInt that may be absent (`T | undefined`
     * or `T | null`): `value` held unboxed, or none (`std::optional`).
     */
    | {
          readonly kind: "optional";
          readonly value: IrRepresentation;
          readonly absent: "null" | "undefined";
      }
    /** A DataView storage holds natively (`bbl::js::DataView`). */
    | { readonly kind: "data-view" }
    /** Parsed JSON data storage holds natively (`bbl::js::JsonValue`). */
    | { readonly kind: "json" }
    /** A native promise settling to `value` (`bbl::js::Promise<T>`). */
    | { readonly kind: "promise"; readonly value: IrRepresentation }
    /** A native tagged union of distinct primitives or native kinds (`std::variant<...>`). */
    | {
          readonly kind: "variant";
          readonly members: readonly IrRepresentation[];
          readonly absent: "none" | "null" | "undefined" | "both";
      }
    /** A typed array storage holds natively, of C++ elements `type`. */
    | {
          readonly kind: "typed-numbers";
          readonly type: string;
      }
    /** A `Map` or `WeakMap` storage holds natively: its keys' and values' kinds. */
    | {
          readonly kind: "typed-map";
          readonly key: IrRepresentation;
          readonly value: IrRepresentation;
          readonly weak?: true;
      }
    /**
     * An entry of a native map a `for...of` over it gives (`[key, value]`),
     * read only at its two indices: its key's and value's kinds.
     */
    | {
          readonly kind: "map-entry";
          readonly key: IrRepresentation;
          readonly value: IrRepresentation;
      }
    /**
     * An object storage holds natively as a dictionary of its own
     * properties (`Record<string, V>`): its values' kind.
     */
    | {
          readonly kind: "typed-dictionary";
          readonly value: IrRepresentation;
      }
    /** A `Set` storage holds natively: its members' kind. */
    | {
          readonly kind: "typed-set";
          readonly key: IrRepresentation;
      }
    | { readonly kind: "dynamic" };

/** A native struct: its fields, each held as its representation says. */
export interface IrNativeStruct {
    readonly id: number;
    /** What a reference to none is: the one absent value its places may hold. */
    readonly absent: "none" | "null" | "undefined";
    /** Whether every layout in this struct group is an object literal (never a class). */
    readonly literalOnly?: true;
    readonly fields: readonly {
        readonly name: string;
        readonly representation: IrRepresentation;
        /**
         * Whether some literal of the struct lacks the field when made: its
         * none, which no store gives, stands for not set (a spread skips it).
         */
        readonly unset?: true;
        /** Whether no literal, store or spread ever writes the field (always undefined). */
        readonly neverSet?: true;
        /** Whether nothing writes the field once its object is made. */
        readonly fixed?: true;
    }[];
    /** A tuple's (its fields its indices): the length of its longest literal, a shorter one leaving the fields it lacks unset. */
    readonly length?: number;
    /**
     * Whether each object keeps its own keys in their order, where dynamic
     * code reads them and its fields alone do not tell them: literals order
     * them differently, or give `undefined` to a field another lacks.
     */
    readonly keyed?: true;
    /**
     * Whether each object knows if it is frozen: one is, and a store by name,
     * the only kind that may reach it then, throws.
     */
    readonly frozen?: true;
}

/**
 * A value whose storage the analysis decides. A function stands for itself
 * as a value: its `function` representation gives its parameters and the
 * result its definition returns.
 */
export type IrStored =
    | IrExpression
    | IrLocal
    | IrFunction
    | { readonly layout: IrLayout; readonly field: IrField };

/** One concrete target of a closed-set polymorphic method dispatch site. */
export type IrClosedMethodTarget =
    | { readonly kind: "class-method"; readonly fn: IrFunction }
    | { readonly kind: "closure"; readonly fn: IrFunction };

/** What the whole-program storage analysis decided, which emission spells. */
export interface IrStorage {
    representation(value: IrStored): IrRepresentation;
    /**
     * What a literal or a library call makes, where the operation it is given
     * to takes a dynamic value: the native object it boxes for it.
     */
    made(value: IrExpression): IrRepresentation | undefined;
    /** Each native kind a dynamic place holds boxed; none where it may hold anything else. */
    boxed(value: IrExpression): readonly IrRepresentation[];
    /** Each native kind a dynamic place may hold boxed, beside anything else. */
    mayBox(value: IrExpression): readonly IrRepresentation[];
    /** Closed-set polymorphic method targets for a method call site, if proven closed. */
    closedMethodTargets(
        call: IrExpression,
    ): readonly IrClosedMethodTarget[] | undefined;
    /** Whether a single-target closed method call is sealed (no runtime cache/guard needed). */
    sealedMethod(call: IrExpression): boolean;
    /**
     * What a read of a native struct's field always gives where none of the
     * objects it reads has that field given an allocation: the absent value
     * its type admits, undefined where it may be another value.
     */
    absentRead(
        read: IrExpression & { kind: "property" },
    ): "null" | "undefined" | undefined;
    /** Whether an optional call never runs: nothing gives the field it calls a function, and it evaluates no argument. */
    uncalled(call: IrExpression): boolean;
    /** Whether no object or function the program makes is where a read finds its value: past the elements a list's literal gives. */
    findsNothing(read: IrExpression): boolean;
    /** The functions the field a method call names holds. */
    fieldFunctions(call: IrExpression): readonly IrFunction[];
    /** How a native closure is given the `this` it reads; none for a value. */
    receiver(fn: IrFunction): IrRepresentation | undefined;
    /** Whether `fn` is only invoked via closed-set method dispatch (parameters/return need not box). */
    closedMethodOnly(fn: IrFunction): boolean;
    /** Whether `fn` is proven never invoked dynamically (direct/closed calls only, even if boxed as a value). */
    neverCalledDynamically(fn: IrFunction): boolean;
    /** Whether a dynamic place holds the native function `fn` boxed: what it takes and returns crosses `bbl::ir::Value`. */
    boxedFunction(fn: IrFunction): boolean;
    /** Whether a native `fn` carries an identity: it is compared, kept in a set, or boxed. */
    identifiedFunction(fn: IrFunction): boolean;
    /** Whether a native local is boxed at `read`, for the operation that takes it. */
    boxedRead(read: IrExpression): boolean;
    /** The values a spread of `value` gives one by one, where its type says how many (`spreadLanes`). */
    spreadLanes(
        value: IrExpression,
    ): readonly { readonly optional: boolean }[] | undefined;
    /** Whether `fn` is reachable at run time (direct/closed calls from entry, or potentially invoked dynamically). */
    reachable(fn: IrFunction): boolean;
    /** Whether `fn` is a literal-field closure target of a closed-set method call (emits tagged closure). */
    closedMethodClosure(fn: IrFunction): boolean;
    /** Speculative guarded closure targets for an open method call site (always keeps dynamic fallback). */
    speculativeMethodTargets(
        call: IrExpression,
    ): readonly IrClosedMethodTarget[] | undefined;
    /** Speculative guarded closure targets for a call of a function value (always keeps dynamic fallback). */
    speculativeValueTargets(
        call: IrExpression,
    ): readonly IrClosedMethodTarget[] | undefined;
    /** Whether `fn` is a closure target of a speculative guarded call (emits tagged closure, keeps dynamic wrapper). */
    speculativeClosure(fn: IrFunction): boolean;
    /** The `function-ref` holding a closure and those of its signature its places share. */
    functionReference(fn: IrFunction): IrRepresentation | undefined;
    /**
     * The creation-site layouts whose objects can be the value, in id
     * order. Objects are shaped at run time and read through their shape;
     * one layout lets emission read a field directly where the object is
     * never reshaped.
     */
    layouts(value: IrStored): readonly IrLayout[];
    /** Whether the library call `value`, spelled generically, makes a dynamic array its result converts into a native one. */
    converted(value: IrExpression): boolean;
    /** How many of the values a call of several closures is given one of those it reaches takes; undefined where not known. */
    taken(args: readonly IrArgument[]): number | undefined;
    /** How many parameters the functions `value` may be have at most; undefined where it may be one the analysis does not follow. */
    parametersOf(value: IrExpression): number | undefined;
    /** The functions a value may be that have a parameter. */
    functionsTaking(value: IrExpression): readonly IrFunction[];
    /** Whether `JSON.stringify` of a value may answer undefined, by its type (`mayStringifyNothing`). */
    stringifiesNothing(value: IrExpression): boolean;
    /** Whether `value` reads a property nothing gives any of the literals its object may be: it is undefined. */
    readsLacked(value: IrExpression): boolean;
    /** Whether none of the literals and instances `value` holds has a field `name`. */
    lacksField(value: IrStored, name: string): boolean;
    /** Whether a spread of `value` gives a field `name`: a literal it holds has one, or its type says so of a document. */
    givesField(value: IrExpression, name: string): boolean;
    /** Whether an expression's type names the field `name` of the objects it holds, or says nothing of their fields. */
    namesField(value: IrExpression, name: string): boolean;
    /**
     * What an engine object's slot `value` reads holds where empty and the
     * read's type, narrowed by an earlier store or test, leaves out
     * (`scene.camera` past a store and a `removeFromScene`).
     */
    emptySlot(value: IrExpression): "null" | "undefined" | undefined;
    /** Whether no object the program makes is ever in field `name` of the literals and instances `value` holds. */
    holdsNoObject(value: IrStored, name: string): boolean;
    /** Whether `value`, whose type names only objects, is given none anywhere: null or undefined where it is read. */
    holdsNothing(value: IrExpression): boolean;
    /**
     * Whether a property or element read of a number, which may be the
     * undefined of a missing key, is held as a number, its undefined NaN:
     * its consumer takes undefined as NaN (an arithmetic operand, a
     * condition, a local only such places read).
     */
    lenient(value: IrExpression): boolean;
    /** Whether every read of a number local is one: it may hold undefined as NaN. */
    lenientLocal(local: IrLocal): boolean;
    /** Whether the program never reads a local. */
    unread(local: IrLocal): boolean;
    /**
     * Whether every array `value` may be is proved to have no empty slot:
     * its elements are read and given to callbacks with no test of one.
     */
    dense(value: IrExpression): boolean;
    /** Whether a search's callback may take slots from the array it runs over. */
    shortens(callback: IrFunction): boolean;
    /**
     * How an async function's promise holds its value where each `await`
     * of its call reads it natively: its coroutine settles a native
     * promise of it, which no value holds. Undefined where its promise is
     * a value.
     */
    settled(fn: IrFunction): IrRepresentation | undefined;
    /** How a class's instances are held: a native struct, or dynamically. */
    instances(cls: IrClass): IrRepresentation;
    /** Whether every read of a local holding a closure calls it directly (`localClosure`): it holds no value. */
    calledOnly(local: IrLocal): boolean;
    /** The native structs storage holds object literals in, in id order (`struct` representations). */
    nativeStructs(): readonly IrNativeStruct[];
    /**
     * The slot of a property read or store's field where one layout, never
     * reshaped, reaches its object (`property` and `place` reads): emission
     * reads that slot directly, guarded by the layout's shape.
     */
    field(value: {
        readonly object: IrExpression;
        readonly name: string;
    }): { readonly layout: IrLayout; readonly slot: number } | undefined;
    /**
     * The library class (`MutationObserver`) whose construction is every
     * value a variable read holds, absence aside.
     */
    libraryClass(value: IrExpression): string | undefined;
    /**
     * Why storage holds values dynamically, one tab-separated line each:
     * an allocation (the rule and site that decided it), a local or a
     * native struct's field (its type, or what it holds).
     */
    report(): readonly string[];
}

/** One member of an `object-members` literal, in source order. */
export type IrObjectMember =
    /** A data member (`a: v`, `a`, a method): sets the layout field at index `field`. */
    | {
          readonly kind: "field";
          readonly field: number;
          readonly value: IrExpression;
      }
    /** `...value`: copies its own enumerable properties; null or undefined copies none. */
    | { readonly kind: "spread"; readonly value: IrExpression }
    /**
     * What makes `rest` in `const { a, ...rest } = value`: copies the
     * own enumerable properties of `value` that `excluded` does not name; a
     * TypeError where it is null or undefined.
     */
    | {
          readonly kind: "rest";
          readonly value: IrExpression;
          readonly excluded: readonly string[];
      }
    /** `[key]: value` with a key only the run time knows: sets that key. */
    | {
          readonly kind: "keyed";
          readonly key: IrExpression;
          readonly value: IrExpression;
      }
    /**
     * `get k() {}` and `set k(v) {}`: the accessor property at the layout
     * field at index `field`, defined where the first of its halves is.
     * Each function's `this` is the object read or written through.
     */
    | ({ readonly kind: "accessor"; readonly field: number } & IrAccessor);

/** An argument or array element, spread or not. */
export interface IrArgument {
    readonly value: IrExpression;
    readonly spread: boolean;
    /** Whether a spread array leaves out its holes (`flat`). */
    readonly skipsHoles?: true;
}

/** `expression` through its views. */
export function unview(expression: IrExpression): IrExpression {
    return expression.kind === "view" ? unview(expression.value) : expression;
}

/** Whether `expression` is a value the program asserts present (`x!`), which nothing checks at run time. */
export function assertedPresent(expression: IrExpression): boolean {
    return (
        expression.kind === "view" && ts.isNonNullExpression(expression.node)
    );
}

/** The operators that compare two values for equality. */
export const EQUALITY_OPERATORS: ReadonlySet<string> = new Set([
    "===",
    "!==",
    "==",
    "!=",
]);

/** The sole non-spread argument of `Object.freeze(value)`, or undefined otherwise. */
export function frozenArgument(
    expression: IrExpression,
): IrExpression | undefined {
    const read = unview(expression);
    return read.kind === "call" &&
        read.callee.kind === "intrinsic" &&
        read.callee.name === "Object.freeze" &&
        read.arguments.length === 1 &&
        !read.arguments[0]!.spread
        ? read.arguments[0]!.value
        : undefined;
}

/**
 * The initializers of the locals the program never reassigns after
 * their declaration (`const MODEL_URL = "..."`): a read of one holding a
 * primitive has its initializer's value at generation.
 */
const localInitializers = new WeakMap<IrLocal, IrExpression>();

/** The initializer of a local the program never reassigns after its declaration (`localInitializers`). */
export function localInitializer(local: IrLocal): IrExpression | undefined {
    return localInitializers.get(local);
}

/** Records the declaration initializer of a never-reassigned local (`localInitializers`). */
export function recordLocalInitializer(
    local: IrLocal,
    initializer: IrExpression,
): void {
    localInitializers.set(local, initializer);
}

/** A local id no function of the program uses yet. */
export function freshLocalId(program: IrProgram): number {
    let highest = 0;
    for (const fn of program.functions) {
        for (const local of fn.locals) highest = Math.max(highest, local.id);
        for (const parameter of fn.parameters)
            highest = Math.max(highest, parameter.local.id);
    }
    return highest + 1;
}

/** A function id no function of the program uses yet. */
export function freshFunctionId(functions: readonly IrFunction[]): number {
    let highest = -1;
    for (const fn of functions) highest = Math.max(highest, fn.id);
    return highest + 1;
}

/** Whether `expression` (through views) is a `null` or `undefined` constant. */
export function isNullishConstant(expression: IrExpression): boolean {
    const read = unview(expression);
    return (
        read.kind === "constant" &&
        (read.value === null || read.value === undefined)
    );
}

/** Whether `expression` (through views) is the `undefined` constant. */
export function isUndefinedConstant(expression: IrExpression): boolean {
    const read = unview(expression);
    return read.kind === "constant" && read.value === undefined;
}

/** The global object (`window`, `globalThis`) read as a value, through views. */
export function isGlobalObject(expression: IrExpression): boolean {
    const global = unview(expression);
    return (
        global.kind === "global" &&
        (global.name === "window" || global.name === "globalThis")
    );
}

/**
 * The pinned export an engine call calls (`createSphere`): the package
 * entry's, or a subpath module's the operations table names
 * (`PINNED_SUBPATH_OPERATIONS`); undefined for any other expression.
 */
export function engineCallName(expression: IrExpression): string | undefined {
    return expression.kind === "call" && expression.callee.kind === "intrinsic"
        ? engineOperationName(expression.callee.name)
        : undefined;
}

/** The engine operation a library function's qualified name names. */
export function engineOperationName(qualified: string): string | undefined {
    const [module, name] = qualified.split("#");
    return module === babylonPackages[0] ||
        PINNED_SUBPATH_OPERATIONS.has(qualified)
        ? name
        : undefined;
}
