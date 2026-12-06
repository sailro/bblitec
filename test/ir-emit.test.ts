/**
 * C++ emission of the IR (src/ir/emit-cpp.ts) over the bbl::ir runtime.
 * Until the frontend lands, each program's IR is built here by hand from
 * its TypeScript source, whose checker types a storage answers from; the
 * same source runs in Node, and the generated C++ must print the same.
 */
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { format } from "node:util";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { CompileError } from "../src/compiler/compile-error.js";
import { createCompilerProgram } from "../src/compiler/program.js";
import { compileIrSource } from "../src/ir/compile.js";
import { emitProgram } from "../src/ir/emit-cpp.js";
import { analyzeStorage } from "../src/ir/storage.js";
import type {
    IrArgument,
    IrBinaryOperator,
    IrBlock,
    IrCallee,
    IrClass,
    IrExpression,
    IrFunction,
    IrLayout,
    IrLocal,
    IrPlace,
    IrProgram,
    IrStatement,
} from "../src/ir/model.js";
import {
    OBSERVE_CONSOLE_FLAGS,
    optionalNativeFixtureTools,
    runGeneratedProgram,
    irRuntimeMacroFlags,
} from "./native-fixture.js";

const native = optionalNativeFixtureTools(false);

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** Builds a program's IR from its source's declarations and checker types. */
class IrBuilder {
    public readonly checker: ts.TypeChecker;
    public readonly file: ts.SourceFile;
    public readonly functions: IrFunction[] = [];
    public readonly classes: IrClass[] = [];
    public readonly layouts: IrLayout[] = [];
    public readonly entry: IrFunction;
    private ids = 0;

    public constructor(
        name: string,
        public readonly source: string,
    ) {
        const compiled = createCompilerProgram(
            source,
            `artifacts/ir-emit/${name}.ts`,
        );
        this.checker = compiled.checker;
        this.file = compiled.sourceFile;
        this.entry = this.function(
            "entry",
            this.file,
            this.checker.getVoidType(),
        );
    }

    public get number(): ts.Type {
        return this.checker.getNumberType();
    }
    public get string(): ts.Type {
        return this.checker.getStringType();
    }
    public get boolean(): ts.Type {
        return this.checker.getBooleanType();
    }
    public get void(): ts.Type {
        return this.checker.getVoidType();
    }
    public get any(): ts.Type {
        return this.checker.getAnyType();
    }

    /** The source nodes of a kind, in source order. */
    public nodes<T extends ts.Node>(guard: (node: ts.Node) => node is T): T[] {
        const found: T[] = [];
        const visit = (node: ts.Node): void => {
            if (guard(node)) found.push(node);
            ts.forEachChild(node, visit);
        };
        visit(this.file);
        return found;
    }

    /** The `occurrence`th declaration named `name`. */
    public declaration(
        name: string,
        occurrence = 0,
    ): ts.NamedDeclaration & { name: ts.Identifier } {
        const found = this.nodes(
            (node): node is ts.NamedDeclaration & { name: ts.Identifier } =>
                (ts.isVariableDeclaration(node) ||
                    ts.isParameter(node) ||
                    ts.isFunctionDeclaration(node) ||
                    ts.isClassDeclaration(node) ||
                    ts.isMethodDeclaration(node)) &&
                node.name !== undefined &&
                ts.isIdentifier(node.name) &&
                node.name.text === name,
        )[occurrence];
        assert.ok(found, `declaration ${name}#${occurrence}`);
        return found;
    }

    public typeOf(name: string, occurrence = 0): ts.Type {
        return this.checker.getTypeAtLocation(
            this.declaration(name, occurrence).name,
        );
    }

    public function(
        name: string,
        declaration: ts.Node,
        returnType: ts.Type,
        owner?: IrClass,
        async = false,
        generator = false,
    ): IrFunction {
        const fn: IrFunction = {
            id: this.ids++,
            name,
            declaration,
            parameters: [],
            locals: [],
            captures: [],
            body: { statements: [] },
            returnType,
            async,
            generator,
            ...(owner ? { owner } : {}),
        };
        this.functions.push(fn);
        return fn;
    }

    /** A function declared in the source (a function, a method, an arrow), its parameters created. */
    public declared(
        declaration: ts.SignatureDeclaration,
        name: string,
        owner?: IrClass,
    ): { readonly fn: IrFunction; readonly parameters: IrLocal[] } {
        const signature =
            this.checker.getSignatureFromDeclaration(declaration)!;
        const async =
            (ts.getCombinedModifierFlags(declaration) &
                ts.ModifierFlags.Async) !==
            0;
        const fn = this.function(
            name,
            declaration,
            signature.getReturnType(),
            owner,
            async,
            "asteriskToken" in declaration &&
                declaration.asteriskToken !== undefined,
        );
        const parameters = declaration.parameters.map((parameter) => {
            const local = this.local(
                fn,
                parameter.name.getText(),
                this.checker.getTypeAtLocation(parameter),
                parameter,
            );
            fn.locals.pop();
            fn.parameters.push({
                local,
                rest: parameter.dotDotDotToken !== undefined,
            });
            return local;
        });
        return { fn, parameters };
    }

    /** A function declaration of the source, by name. */
    public named(name: string): {
        readonly fn: IrFunction;
        readonly parameters: IrLocal[];
    } {
        const declaration = this.nodes(ts.isFunctionDeclaration).find(
            (node) => node.name?.text === name,
        )!;
        return this.declared(declaration, name);
    }

    public arrow(index: number): {
        readonly fn: IrFunction;
        readonly parameters: IrLocal[];
    } {
        const arrow = this.nodes(ts.isArrowFunction)[index]!;
        return this.declared(arrow, `arrow${index}`);
    }

    public local(
        fn: IrFunction,
        name: string,
        type?: ts.Type,
        declaration?: ts.Node,
        occurrence = 0,
    ): IrLocal {
        const node = declaration ?? this.declaration(name, occurrence);
        const local: IrLocal = {
            id: this.ids++,
            name,
            type:
                type ??
                this.checker.getTypeAtLocation(
                    ts.isVariableDeclaration(node) ? node.name : node,
                ),
            declaration: node,
            function: fn,
            captured: false,
            reassigned: true,
        };
        fn.locals.push(local);
        return local;
    }

    /** `fn` reads or writes `local`, which another function declares. */
    public capture(fn: IrFunction, local: IrLocal): void {
        fn.captures.push(local);
        local.captured = true;
    }

    /** The layout an object literal (the `index`th of the source) creates, its fields in order. */
    public literalLayout(index: number): IrLayout {
        const literal = this.nodes(ts.isObjectLiteralExpression)[index]!;
        const type = this.checker.getTypeAtLocation(literal);
        const layout: IrLayout = {
            id: this.layouts.length,
            site: literal,
            kind: "literal",
            fields: this.checker.getPropertiesOfType(type).map((property) => ({
                name: property.name,
                type: this.checker.getTypeOfSymbolAtLocation(property, literal),
            })),
        };
        this.layouts.push(layout);
        return layout;
    }

    /** A class, its layout holding its instances' fields, base fields first. */
    public class(
        name: string,
        base?: IrClass,
    ): Mutable<IrClass> & { methods: Map<string, IrFunction> } {
        const declaration = this.nodes(ts.isClassDeclaration).find(
            (node) => node.name?.text === name,
        )!;
        const instance = this.checker.getTypeAtLocation(declaration);
        const fields = this.checker
            .getPropertiesOfType(instance)
            .filter(
                (property) =>
                    !(property.getDeclarations() ?? []).some(
                        ts.isMethodDeclaration,
                    ),
            )
            .map((property) => ({
                name: property.name,
                type: this.checker.getTypeOfSymbolAtLocation(
                    property,
                    declaration,
                ),
            }));
        const inherited = base
            ? base.layout.fields.map((field) => field.name)
            : [];
        fields.sort(
            (left, right) =>
                Number(!inherited.includes(left.name)) -
                Number(!inherited.includes(right.name)),
        );
        const layout: Mutable<IrLayout> = {
            id: this.layouts.length,
            site: declaration,
            kind: "class",
            fields,
        };
        const cls: Mutable<IrClass> & { methods: Map<string, IrFunction> } = {
            id: this.classes.length,
            name,
            declaration,
            layout,
            methods: new Map(),
            accessors: new Map(),
            statics: new Map(),
            privates: [],
            keyedMethods: [],
            ...(base ? { base } : {}),
        };
        layout.class = cls;
        this.layouts.push(layout);
        this.classes.push(cls);
        return cls;
    }

    public method(
        cls: Mutable<IrClass> & { methods: Map<string, IrFunction> },
        name: string,
    ): { readonly fn: IrFunction; readonly parameters: IrLocal[] } {
        const declaration = this.nodes(ts.isMethodDeclaration).find(
            (method) =>
                method.parent === cls.declaration &&
                method.name.getText() === name,
        )!;
        const method = this.declared(declaration, name, cls);
        cls.methods.set(name, method.fn);
        return method;
    }

    public constructorOf(cls: Mutable<IrClass>): {
        readonly fn: IrFunction;
        readonly parameters: IrLocal[];
    } {
        const declaration = this.nodes(ts.isConstructorDeclaration).find(
            (node) => node.parent === cls.declaration,
        )!;
        const construct = this.declared(declaration, "constructor", cls);
        cls.construct = construct.fn;
        return construct;
    }

    public program(): IrProgram {
        return {
            entry: this.entry,
            modules: [],
            startup: [],
            functions: this.functions,
            classes: this.classes,
            layouts: this.layouts,
            erasedBrowser: [],
        };
    }

    // ── expressions ───────────────────────────────────────────────────

    public constant(
        value: number | string | boolean | null | undefined,
    ): IrExpression {
        const type =
            typeof value === "number"
                ? this.number
                : typeof value === "string"
                  ? this.string
                  : typeof value === "boolean"
                    ? this.boolean
                    : value === null
                      ? this.checker.getNullType()
                      : this.checker.getUndefinedType();
        return { kind: "constant", value, node: this.file, type };
    }

    public get(local: IrLocal): IrExpression {
        return {
            kind: "local",
            local,
            node: local.declaration,
            type: local.type,
        };
    }

    public self(type: ts.Type): IrExpression {
        return { kind: "this", node: this.file, type };
    }

    public property(
        object: IrExpression,
        name: string,
        optional = false,
    ): IrExpression {
        const type = this.checker.getTypeOfSymbolAtLocation(
            this.checker.getPropertyOfType(
                this.checker.getNonNullableType(object.type),
                name,
            )!,
            this.file,
        );
        return {
            kind: "property",
            object,
            name,
            optional,
            node: object.node,
            type,
        };
    }

    public element(object: IrExpression, index: IrExpression): IrExpression {
        const type =
            this.checker.getIndexTypeOfType(object.type, ts.IndexKind.Number) ??
            this.any;
        return {
            kind: "element",
            object,
            index,
            optional: false,
            node: object.node,
            type,
        };
    }

    private argumentsOf(values: readonly IrExpression[]): IrArgument[] {
        return values.map((value) => ({ value, spread: false }));
    }

    public call(
        callee: IrCallee,
        values: readonly IrExpression[],
        type: ts.Type,
    ): IrExpression {
        return {
            kind: "call",
            callee,
            arguments: this.argumentsOf(values),
            optional: false,
            node: this.file,
            type,
        };
    }

    public callFunction(
        fn: IrFunction,
        ...values: IrExpression[]
    ): IrExpression {
        return this.call(
            { kind: "function", function: fn },
            values,
            fn.returnType,
        );
    }

    public callMethod(
        receiver: IrExpression,
        name: string,
        ...values: IrExpression[]
    ): IrExpression {
        const method = this.checker.getTypeOfSymbolAtLocation(
            this.checker.getPropertyOfType(receiver.type, name)!,
            this.file,
        );
        const [signature] = method.getCallSignatures();
        return this.call(
            { kind: "method", receiver, name, optional: false },
            values,
            signature!.getReturnType(),
        );
    }

    public callValue(
        value: IrExpression,
        ...values: IrExpression[]
    ): IrExpression {
        const [signature] = value.type.getCallSignatures();
        return this.call(
            { kind: "value", value },
            values,
            signature!.getReturnType(),
        );
    }

    public intrinsic(
        name: string,
        type: ts.Type,
        receiver: IrExpression | undefined,
        ...values: IrExpression[]
    ): IrExpression {
        return this.call(
            {
                kind: "intrinsic",
                name,
                ...(receiver ? { receiver } : {}),
                optional: false,
            },
            values,
            type,
        );
    }

    public log(...values: IrExpression[]): IrStatement {
        return this.statement(
            this.intrinsic("console.log", this.void, undefined, ...values),
        );
    }

    public construct(cls: IrClass, ...values: IrExpression[]): IrExpression {
        return {
            kind: "new",
            class: cls,
            arguments: this.argumentsOf(values),
            node: this.file,
            type: this.checker.getTypeAtLocation(cls.declaration),
        };
    }

    public object(layout: IrLayout, ...fields: IrExpression[]): IrExpression {
        return {
            kind: "object",
            layout,
            fields,
            node: layout.site,
            type: this.checker.getTypeAtLocation(layout.site),
        };
    }

    public array(type: ts.Type, ...values: IrExpression[]): IrExpression {
        return {
            kind: "array",
            elements: this.argumentsOf(values),
            node: this.file,
            type,
        };
    }

    public closure(fn: IrFunction): IrExpression {
        return {
            kind: "closure",
            function: fn,
            node: fn.declaration,
            type: this.checker.getTypeAtLocation(fn.declaration),
        };
    }

    public binary(
        operator: IrBinaryOperator,
        left: IrExpression,
        right: IrExpression,
    ): IrExpression {
        const comparison = [
            "<",
            "<=",
            ">",
            ">=",
            "==",
            "!=",
            "===",
            "!==",
            "in",
            "instanceof",
        ].includes(operator);
        const stringy = [left, right].some(
            (side) => side.type.flags & ts.TypeFlags.StringLike,
        );
        const type = comparison
            ? this.boolean
            : operator === "+" && stringy
              ? this.string
              : this.number;
        return { kind: "binary", operator, left, right, node: this.file, type };
    }

    public assign(
        target: IrPlace,
        value: IrExpression,
        operator?: IrBinaryOperator,
    ): IrExpression {
        return {
            kind: "assign",
            target,
            value,
            ...(operator ? { operator } : {}),
            node: this.file,
            type: value.type,
        };
    }

    public increment(
        local: IrLocal,
        operator: "++" | "--" = "++",
    ): IrExpression {
        return {
            kind: "update",
            target: { kind: "local", local },
            operator,
            prefix: false,
            node: this.file,
            type: this.number,
        };
    }

    public template(
        strings: readonly string[],
        ...values: IrExpression[]
    ): IrExpression {
        return {
            kind: "template",
            strings,
            values,
            node: this.file,
            type: this.string,
        };
    }

    public view(value: IrExpression, type: ts.Type): IrExpression {
        return { kind: "view", value, node: value.node, type };
    }

    // ── statements ────────────────────────────────────────────────────

    public statement(value: IrExpression): IrStatement {
        return { kind: "expression", value };
    }

    public declare(local: IrLocal, initializer?: IrExpression): IrStatement {
        return {
            kind: "declare",
            local,
            ...(initializer ? { initializer } : {}),
        };
    }

    public block(...statements: IrStatement[]): IrBlock {
        return { statements };
    }
}

/**
 * Runs the source in Node: the lines it prints (more as its promise jobs
 * run), and the uncaught error that ends its script, if any.
 */
function nodeStart(source: string): {
    readonly lines: readonly string[];
    readonly uncaught: string | undefined;
} {
    const lines: string[] = [];
    let uncaught: string | undefined;
    try {
        runInNewContext(
            ts.transpileModule(source, {
                compilerOptions: {
                    target: ts.ScriptTarget.ESNext,
                    module: ts.ModuleKind.None,
                    // As the compiler compiles it: strict (`strict` implies it).
                    alwaysStrict: true,
                },
            }).outputText,
            {
                // What every console method prints, in order, as the
                // fixtures observe it (`OBSERVE_CONSOLE_FLAGS`).
                console: Object.fromEntries(
                    ["log", "error", "warn", "info", "debug"].map((method) => [
                        method,
                        (...values: unknown[]) => lines.push(format(...values)),
                    ]),
                ),
                exports: {},
            },
        );
    } catch (error) {
        uncaught =
            error instanceof Error
                ? `${error.name}: ${error.message}`
                : String(error);
    }
    return { lines, uncaught };
}

const printed = (lines: readonly string[]): string =>
    lines.map((line) => `${line}\n`).join("");

/** What the source's script prints in Node, and the uncaught error that ends it, if any. */
function nodeRun(source: string): {
    readonly stdout: string;
    readonly uncaught: string | undefined;
} {
    const { lines, uncaught } = nodeStart(source);
    return { stdout: printed(lines), uncaught };
}

/** What the source prints in Node once its script and its promise jobs ran. */
async function nodeSettled(source: string): Promise<{
    readonly stdout: string;
    readonly uncaught: string | undefined;
}> {
    const { lines, uncaught } = nodeStart(source);
    await new Promise((resolve) => setImmediate(resolve));
    return { stdout: printed(lines), uncaught };
}

/** Emits the IR, compiles and runs it natively, and checks it prints what Node printed. */
function check(
    t: TestContext,
    name: string,
    builder: IrBuilder,
): Promise<void> {
    const program = builder.program();
    const cpp = emitProgram(program, analyzeStorage(program, builder.checker));
    const expected = nodeRun(builder.source);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            if (expected.uncaught === undefined) {
                runGeneratedProgram(native!, `ir-emit/${name}`, cpp, {
                    expectedOutput: expected.stdout,
                    flags: OBSERVE_CONSOLE_FLAGS,
                });
                return;
            }
            assert.throws(
                () =>
                    runGeneratedProgram(native!, `ir-emit/${name}`, cpp, {
                        flags: OBSERVE_CONSOLE_FLAGS,
                    }),
                (error: Error) => {
                    assert.match(error.message, /exit 1 \(0x1\)/);
                    assert.ok(
                        error.message.includes(
                            `Uncaught application error: ${expected.uncaught}`,
                        ),
                        error.message,
                    );
                    assert.ok(
                        error.message.includes(`stdout:\n${expected.stdout}`),
                        error.message,
                    );
                    return true;
                },
            );
        },
    );
}

test("records of two layouts are read through one view", async (t) => {
    const source = `
interface Named { name: string }
const a = { name: "box", size: 3 };
const b = { id: 7, name: "ball" };
function greet(n: Named): string { return "hi " + n.name; }
const all: Named[] = [a, b];
for (const n of all) console.log(greet(n));
console.log(a.size + b.id, all.length);
`;
    const b = new IrBuilder("records", source);
    const main = b.entry;
    const box = b.literalLayout(0);
    const ball = b.literalLayout(1);
    const greet = b.named("greet");
    greet.fn.body.statements.push({
        kind: "return",
        value: b.binary(
            "+",
            b.constant("hi "),
            b.property(b.get(greet.parameters[0]!), "name"),
        ),
    });
    const a = b.local(main, "a");
    const ballLocal = b.local(main, "b");
    const all = b.local(main, "all");
    const n = b.local(main, "n");
    main.body.statements.push(
        b.declare(a, b.object(box, b.constant("box"), b.constant(3))),
        b.declare(ballLocal, b.object(ball, b.constant(7), b.constant("ball"))),
        b.declare(
            all,
            b.array(
                all.type,
                b.view(b.get(a), b.typeOf("n", 1)),
                b.view(b.get(ballLocal), b.typeOf("n", 1)),
            ),
        ),
        {
            kind: "for-of",
            await: false,
            local: n,
            iterable: b.get(all),
            body: b.block(b.log(b.callFunction(greet.fn, b.get(n)))),
        },
        b.log(
            b.binary(
                "+",
                b.property(b.get(a), "size"),
                b.property(b.get(ballLocal), "id"),
            ),
            b.property(b.get(all), "length"),
        ),
    );
    const program = b.program();
    const cpp = emitProgram(program, analyzeStorage(program, b.checker));
    // Objects are shaped at run time: each property site reads through its inline cache.
    assert.match(
        cpp,
        /bbl::ir::(?:get(?:_in)?|field_number)\(g\d+_a\.ref\("a"\), (?:shape_\d+\(\), \d+, )?"size", cache_\d+\)/,
    );
    assert.match(cpp, /bbl::ir::get\(l\d+_n, "name", cache_\d+\)/);
    await check(t, "records", b);
});

test("arrays push, index, iterate and map", async (t) => {
    const source = `
const xs: number[] = [3, 1, 4];
xs.push(1, 5);
let sum = 0;
for (let i = 0; i < xs.length; i++) sum += xs[i];
console.log(xs.length, sum);
const doubled = xs.map((x) => x * 2);
console.log(doubled.join("-"), xs.indexOf(4), xs.slice(1, 3));
const words: string[] = ["a", "b"];
words[2] = "c";
console.log(words, words.length, \`\${words[0]}\${sum}!\`);
`;
    const b = new IrBuilder("arrays", source);
    const main = b.entry;
    const xs = b.local(main, "xs");
    const sum = b.local(main, "sum");
    const i = b.local(main, "i");
    const doubled = b.local(main, "doubled");
    const words = b.local(main, "words");
    const twice = b.arrow(0);
    twice.fn.body.statements.push({
        kind: "return",
        value: b.binary("*", b.get(twice.parameters[0]!), b.constant(2)),
    });
    const numbers = b.typeOf("xs");
    main.body.statements.push(
        b.declare(
            xs,
            b.array(numbers, b.constant(3), b.constant(1), b.constant(4)),
        ),
        b.statement(
            b.intrinsic(
                "Array.prototype.push",
                b.number,
                b.get(xs),
                b.constant(1),
                b.constant(5),
            ),
        ),
        b.declare(sum, b.constant(0)),
        {
            kind: "block",
            body: b.block(b.declare(i, b.constant(0)), {
                kind: "loop",
                test: b.binary("<", b.get(i), b.property(b.get(xs), "length")),
                testAfter: false,
                update: b.increment(i),
                body: b.block(
                    b.statement(
                        b.assign(
                            { kind: "local", local: sum },
                            b.element(b.get(xs), b.get(i)),
                            "+",
                        ),
                    ),
                ),
            }),
        },
        b.log(b.property(b.get(xs), "length"), b.get(sum)),
        b.declare(
            doubled,
            b.intrinsic(
                "Array.prototype.map",
                numbers,
                b.get(xs),
                b.closure(twice.fn),
            ),
        ),
        b.log(
            b.intrinsic(
                "Array.prototype.join",
                b.string,
                b.get(doubled),
                b.constant("-"),
            ),
            b.intrinsic(
                "Array.prototype.indexOf",
                b.number,
                b.get(xs),
                b.constant(4),
            ),
            b.intrinsic(
                "Array.prototype.slice",
                numbers,
                b.get(xs),
                b.constant(1),
                b.constant(3),
            ),
        ),
        b.declare(
            words,
            b.array(b.typeOf("words"), b.constant("a"), b.constant("b")),
        ),
        b.statement(
            b.assign(
                { kind: "element", object: b.get(words), index: b.constant(2) },
                b.constant("c"),
            ),
        ),
        b.log(
            b.get(words),
            b.property(b.get(words), "length"),
            b.template(
                ["", "", "!"],
                b.element(b.get(words), b.constant(0)),
                b.get(sum),
            ),
        ),
    );
    await check(t, "arrays", b);
});

test("closures share captured locals", async (t) => {
    const source = `
function counter(): () => number {
    let count = 0;
    return () => { count += 1; return count; };
}
const next = counter();
next();
next();
console.log(next());
const adders: ((x: number) => number)[] = [];
for (const k of [1, 2, 3]) adders.push((x) => x + k);
console.log(adders.map((f) => f(10)));
`;
    const b = new IrBuilder("closures", source);
    const main = b.entry;
    const counter = b.named("counter");
    const count = b.local(counter.fn, "count");
    const increment = b.arrow(0);
    b.capture(increment.fn, count);
    increment.fn.body.statements.push(
        b.statement(
            b.assign({ kind: "local", local: count }, b.constant(1), "+"),
        ),
        { kind: "return", value: b.get(count) },
    );
    counter.fn.body.statements.push(b.declare(count, b.constant(0)), {
        kind: "return",
        value: b.closure(increment.fn),
    });
    const next = b.local(main, "next");
    const adders = b.local(main, "adders");
    const k = b.local(main, "k");
    const add = b.arrow(1);
    b.capture(add.fn, k);
    add.fn.body.statements.push({
        kind: "return",
        value: b.binary("+", b.get(add.parameters[0]!), b.get(k)),
    });
    const apply = b.arrow(2);
    apply.fn.body.statements.push({
        kind: "return",
        value: b.callValue(b.get(apply.parameters[0]!), b.constant(10)),
    });
    const numbers = b.checker.getTypeAtLocation(
        b.nodes(ts.isArrayLiteralExpression)[1]!,
    );
    main.body.statements.push(
        b.declare(next, b.callFunction(counter.fn)),
        b.statement(b.callValue(b.get(next))),
        b.statement(b.callValue(b.get(next))),
        b.log(b.callValue(b.get(next))),
        b.declare(adders, b.array(adders.type)),
        {
            kind: "for-of",
            await: false,
            local: k,
            iterable: b.array(
                numbers,
                b.constant(1),
                b.constant(2),
                b.constant(3),
            ),
            body: b.block(
                b.statement(
                    b.intrinsic(
                        "Array.prototype.push",
                        b.number,
                        b.get(adders),
                        b.closure(add.fn),
                    ),
                ),
            ),
        },
        b.log(
            b.intrinsic(
                "Array.prototype.map",
                numbers,
                b.get(adders),
                b.closure(apply.fn),
            ),
        ),
    );
    await check(t, "closures", b);
});

test("classes inherit fields and dispatch overridden methods", async (t) => {
    const source = `
class Animal {
    name: string;
    constructor(name: string) { this.name = name; }
    speak(): string { return this.name + " makes a sound"; }
    describe(): string { return "[" + this.speak() + "]"; }
}
class Dog extends Animal {
    tricks: number;
    constructor(name: string, tricks: number) { super(name); this.tricks = tricks; }
    speak(): string { return this.name + " barks " + this.tricks; }
}
const pets: Animal[] = [new Animal("cat"), new Dog("rex", 2)];
for (const p of pets) console.log(p.describe());
console.log(pets[1] instanceof Dog, pets[0] instanceof Dog, pets[1]);
`;
    const b = new IrBuilder("classes", source);
    const main = b.entry;
    const animal = b.class("Animal");
    const dog = b.class("Dog", animal);
    const animalType = b.checker.getTypeAtLocation(animal.declaration);
    const dogType = b.checker.getTypeAtLocation(dog.declaration);
    const animalConstructor = b.constructorOf(animal);
    animalConstructor.fn.body.statements.push(
        b.statement(
            b.assign(
                { kind: "property", object: b.self(animalType), name: "name" },
                b.get(animalConstructor.parameters[0]!),
            ),
        ),
    );
    const speak = b.method(animal, "speak");
    speak.fn.body.statements.push({
        kind: "return",
        value: b.binary(
            "+",
            b.property(b.self(animalType), "name"),
            b.constant(" makes a sound"),
        ),
    });
    const describe = b.method(animal, "describe");
    describe.fn.body.statements.push({
        kind: "return",
        value: b.binary(
            "+",
            b.binary(
                "+",
                b.constant("["),
                b.callMethod(b.self(animalType), "speak"),
            ),
            b.constant("]"),
        ),
    });
    const dogConstructor = b.constructorOf(dog);
    dogConstructor.fn.body.statements.push(
        b.statement(
            b.call(
                { kind: "super", class: animal },
                [b.get(dogConstructor.parameters[0]!)],
                b.void,
            ),
        ),
        b.statement(
            b.assign(
                { kind: "property", object: b.self(dogType), name: "tricks" },
                b.get(dogConstructor.parameters[1]!),
            ),
        ),
    );
    const bark = b.method(dog, "speak");
    bark.fn.body.statements.push({
        kind: "return",
        value: b.binary(
            "+",
            b.binary(
                "+",
                b.property(b.self(dogType), "name"),
                b.constant(" barks "),
            ),
            b.property(b.self(dogType), "tricks"),
        ),
    });
    const pets = b.local(main, "pets");
    const p = b.local(main, "p");
    // The class's binding, which the class declaration declares.
    const dogBinding = b.local(
        main,
        "Dog",
        b.checker.getTypeAtLocation(dog.declaration.name!),
        dog.declaration,
    );
    const isDog = (index: number): IrExpression =>
        b.binary(
            "instanceof",
            b.element(b.get(pets), b.constant(index)),
            b.get(dogBinding),
        );
    main.body.statements.push(
        b.declare(
            pets,
            b.array(
                pets.type,
                b.view(b.construct(animal, b.constant("cat")), animalType),
                b.view(
                    b.construct(dog, b.constant("rex"), b.constant(2)),
                    animalType,
                ),
            ),
        ),
        {
            kind: "for-of",
            await: false,
            local: p,
            iterable: b.get(pets),
            body: b.block(b.log(b.callMethod(b.get(p), "describe"))),
        },
        b.log(isDog(1), isDog(0), b.element(b.get(pets), b.constant(1))),
    );
    await check(t, "classes", b);
});

test("exceptions throw any value and run finally blocks", async (t) => {
    const source = `
function check(n: number): number {
    if (n < 0) throw new Error("negative: " + n);
    return n * 2;
}
for (const v of [1, -2]) {
    try {
        console.log(check(v));
    } catch (e) {
        console.log("caught", (e as Error).message);
    } finally {
        console.log("done", v);
    }
}
try {
    throw "plain";
} catch (e) {
    console.log(typeof e, e);
}
check(-1);
`;
    const b = new IrBuilder("exceptions", source);
    const main = b.entry;
    const check_ = b.named("check");
    const n = check_.parameters[0]!;
    const errorType = b.checker.getTypeAtLocation(
        b.nodes(ts.isNewExpression)[0]!,
    );
    check_.fn.body.statements.push(
        {
            kind: "if",
            test: b.binary("<", b.get(n), b.constant(0)),
            then: b.block({
                kind: "throw",
                value: b.intrinsic(
                    "Error",
                    errorType,
                    undefined,
                    b.binary("+", b.constant("negative: "), b.get(n)),
                ),
            }),
        },
        { kind: "return", value: b.binary("*", b.get(n), b.constant(2)) },
    );
    const v = b.local(main, "v");
    const first = b.local(
        main,
        "e",
        b.checker.getUnknownType(),
        b.declaration("e", 0),
    );
    const second = b.local(
        main,
        "e",
        b.checker.getUnknownType(),
        b.declaration("e", 1),
    );
    main.body.statements.push(
        {
            kind: "for-of",
            await: false,
            local: v,
            iterable: b.array(
                b.checker.getTypeAtLocation(
                    b.nodes(ts.isArrayLiteralExpression)[0]!,
                ),
                b.constant(1),
                b.constant(-2),
            ),
            body: b.block({
                kind: "try",
                body: b.block(b.log(b.callFunction(check_.fn, b.get(v)))),
                catchLocal: first,
                handler: b.block(
                    b.log(
                        b.constant("caught"),
                        b.property(b.view(b.get(first), errorType), "message"),
                    ),
                ),
                finalizer: b.block(b.log(b.constant("done"), b.get(v))),
            }),
        },
        {
            kind: "try",
            body: b.block({ kind: "throw", value: b.constant("plain") }),
            catchLocal: second,
            handler: b.block(
                b.log(
                    {
                        kind: "unary",
                        operator: "typeof",
                        operand: b.get(second),
                        node: b.file,
                        type: b.string,
                    },
                    b.get(second),
                ),
            ),
        },
        b.statement(b.callFunction(check_.fn, b.constant(-1))),
    );
    await check(t, "exceptions", b);
});

test("loops break and continue, labeled or not, and switch falls through", async (t) => {
    const source = `
let out = "";
outer: for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
        if (j === 2) continue;
        if (i === 2) continue outer;
        if (i === 3 && j === 1) break outer;
        out += \`\${i}\${j} \`;
    }
}
console.log(out);
let n = 0;
while (true) {
    n++;
    if (n > 5) break;
}
do {
    n--;
} while (n > 3);
switch (n) {
    case 1:
        console.log("one");
    case 3:
        console.log("three");
    case 4:
        console.log("four");
        break;
    default:
        console.log("other");
}
console.log(n);
`;
    const b = new IrBuilder("loops", source);
    const main = b.entry;
    const out = b.local(main, "out");
    const i = b.local(main, "i");
    const j = b.local(main, "j");
    const n = b.local(main, "n");
    const equals = (local: IrLocal, value: number): IrExpression =>
        b.binary("===", b.get(local), b.constant(value));
    const inner: IrStatement = {
        kind: "block",
        body: b.block(b.declare(j, b.constant(0)), {
            kind: "loop",
            test: b.binary("<", b.get(j), b.constant(4)),
            testAfter: false,
            update: b.increment(j),
            body: b.block(
                {
                    kind: "if",
                    test: equals(j, 2),
                    then: b.block({ kind: "continue" }),
                },
                {
                    kind: "if",
                    test: equals(i, 2),
                    then: b.block({ kind: "continue", label: "outer" }),
                },
                {
                    kind: "if",
                    test: {
                        kind: "logical",
                        operator: "&&",
                        left: equals(i, 3),
                        right: equals(j, 1),
                        node: b.file,
                        type: b.boolean,
                    },
                    then: b.block({ kind: "break", label: "outer" }),
                },
                b.statement(
                    b.assign(
                        { kind: "local", local: out },
                        b.template(["", "", " "], b.get(i), b.get(j)),
                        "+",
                    ),
                ),
            ),
        }),
    };
    main.body.statements.push(
        b.declare(out, b.constant("")),
        {
            kind: "block",
            body: b.block(b.declare(i, b.constant(0)), {
                kind: "loop",
                test: b.binary("<", b.get(i), b.constant(4)),
                testAfter: false,
                update: b.increment(i),
                body: b.block(inner),
                label: "outer",
            }),
        },
        b.log(b.get(out)),
        b.declare(n, b.constant(0)),
        {
            kind: "loop",
            test: b.constant(true),
            testAfter: false,
            body: b.block(b.statement(b.increment(n)), {
                kind: "if",
                test: b.binary(">", b.get(n), b.constant(5)),
                then: b.block({ kind: "break" }),
            }),
        },
        {
            kind: "loop",
            test: b.binary(">", b.get(n), b.constant(3)),
            testAfter: true,
            body: b.block(b.statement(b.increment(n, "--"))),
        },
        {
            kind: "switch",
            discriminant: b.get(n),
            cases: [
                {
                    test: b.constant(1),
                    body: b.block(b.log(b.constant("one"))),
                },
                {
                    test: b.constant(3),
                    body: b.block(b.log(b.constant("three"))),
                },
                {
                    test: b.constant(4),
                    body: b.block(b.log(b.constant("four")), { kind: "break" }),
                },
                { body: b.block(b.log(b.constant("other"))) },
            ],
        },
        b.log(b.get(n)),
    );
    await check(t, "loops", b);
});

test("an awaited first operand of a logical expression runs in the coroutine, before its lambda", () => {
    const source = (
        initializer: string,
    ) => `async function main(): Promise<void> {
    const pending: Promise<number[] | undefined> = Promise.resolve(undefined);
    const xs = ${initializer};
    console.log(xs.length);
}
main().catch(console.error);
`;
    const { cpp } = compileIrSource(source("(await pending) ?? []"), {
        fileName: "await-logical.ts",
    });
    assert.match(
        cpp,
        /\[&\]\(auto (\w+)\) -> [^{]*\{ if \(!\(bbl::ir::is_nullish\(\1\)\)\) return [^;]*; return [^;]*; \}\([^;]*co_await /,
    );
    // An await past the first operand would suspend inside the lambda.
    assert.throws(
        () =>
            compileIrSource(
                source(
                    "(Math.random() > 2 ? undefined : [1]) ?? (await pending) ?? []",
                ),
                { fileName: "await-logical.ts" },
            ),
        /`&&`\/`\|\|`\/`\?\?` past its first operand/,
    );
});

test("private names stay out of keys and JSON, and check the objects they are read on", (t) => {
    const source = `
class Account {
    #balance = 0;
    static #count = 0;
    #log: string[] = [];
    constructor(readonly owner: string) {
        Account.#count++;
    }
    get #summary(): string {
        return this.owner + ":" + this.#balance;
    }
    set #amount(value: number) {
        this.#balance += value;
        this.#log.push("+" + value);
    }
    #describe(prefix: string): string {
        return prefix + this.#summary;
    }
    deposit(value: number): Account {
        this.#amount = value;
        return this;
    }
    describe(): string {
        return this.#describe("[") + " " + (this.#describe === this.#describe) + " " + this.#log.join("");
    }
    static count(): number {
        return Account.#count;
    }
    static owns(value: object): boolean {
        return #balance in value;
    }
    static peek(value: object): number {
        return (value as Account).#balance;
    }
}
const a = new Account("ann").deposit(5).deposit(7);
new Account("bob");
console.log(a.describe(), Account.count(), Account.owns(a), Account.owns({}));
console.log(Object.keys(a).join(","), JSON.stringify(a));
for (const key in a) console.log("key", key);
try {
    Account.peek({});
} catch (error) {
    console.log(error instanceof TypeError, (error as Error).message);
}
`;
    const { cpp } = compileIrSource(source, { fileName: "private-names.ts" });
    const expected = nodeRun(source);
    assert.equal(expected.uncaught, undefined);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/private-names", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});

test("indexes a string through its code units, appends to a string in place, views buffers natively, calls native closures directly and remembers key strings, as Node does", (t) => {
    const source = `
function count(text: string, mark: string): number {
    let found = 0;
    for (let i = 0; i < text.length; i++) if (text[i] === mark) found++;
    return found;
}
function letters(n: number): string {
    let s = "";
    for (let i = 0; i < n; i++) {
        s += String.fromCharCode(97 + i);
        s += i;
    }
    return s;
}
function sum(buffer: ArrayBuffer, offset: number, length: number): number {
    const bytes = new Uint8Array(buffer, offset, length);
    let total = new DataView(buffer).getUint16(0, true);
    for (let i = 0; i < bytes.length; i++) total += bytes[i]!;
    const view = new DataView(bytes.buffer, bytes.byteOffset + 1, 2);
    return total * 1000 + view.getUint8(0) * 10 + view.byteLength;
}
function floats(values: number[]): number {
    const typed = new Float32Array(values);
    return typed[1]!;
}
function firstByte(input: ArrayBuffer | Uint8Array): number {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    return bytes[0]! + bytes.length;
}
function key(x: number, z: number): string {
    return \`\${x},\${z}\`;
}
function visit(n: number, at: (i: number) => number): number {
    let total = 0;
    for (let i = 0; i < n; i++) total += at(i);
    return total;
}
function run(scale: number): number {
    const at = (i: number) => i * scale;
    return visit(4, at);
}
function grow(): number {
    const queue = new Int32Array(2);
    queue[0] = 7;
    queue[1] = 8;
    const bigger = new Int32Array(4);
    bigger.set(queue, 1);
    return bigger[1]! * 10 + bigger[2]!;
}
console.log(count("{a}{b}{é}", "{"), count("x".repeat(100) + "é{", "{"));
console.log(key(1, -2), key(1, -2), key(3, 4), run(2), grow(), letters(3), sum(new Uint8Array([1, 2, 3, 4, 5, 6]).buffer, 2, 3));
const shared: number[] = [1, 2.5, 3];
console.log(JSON.stringify(shared), floats(shared));
const raw = new Uint8Array([9, 8, 7]);
console.log(raw.buffer.byteLength, firstByte(raw.buffer));
`;
    const { cpp, manifest } = compileIrSource(source, {
        fileName: "string-index.ts",
    });
    assert.match(cpp, /bbl::js::StringIndex \w+_units\(/);
    assert.match(cpp, /bbl::js::RecentStrings<2>/);
    assert.match(cpp, /std::tuple</);
    assert.match(cpp, /bbl::js::typed_array_set\(/);
    assert.match(cpp, /bbl::js::concat_append\(/);
    assert.match(cpp, /bbl::ir::native_typed_view<std::uint8_t>\(/);
    assert.match(cpp, /bbl::ir::native_data_view\([^;]*\.buffer\(\)/);
    // A dynamic typed array where native ones are: its native handle.
    assert.match(cpp, /bbl::ir::typed_array<std::uint8_t>\(/);
    assert.match(
        cpp,
        /bbl::ir::data_view_get<bbl::ir::DataViewLane::uint16>\([^;]*, 0\.0, true\)/,
    );
    const expected = nodeRun(source);
    assert.equal(expected.uncaught, undefined);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/string-index", cpp, {
                expectedOutput: expected.stdout,
                // The HostObject slot its DataView reaches (platform:web-objects).
                flags: [
                    ...OBSERVE_CONSOLE_FLAGS,
                    ...irRuntimeMacroFlags(manifest.features),
                ],
            });
        },
    );
});

test("holds a primitive that may be absent unboxed, as Node does", (t) => {
    const source = `
function find(values: number[], wanted: number): number | undefined {
    for (const value of values) if (value === wanted) return value;
    return undefined;
}
function label(name?: string): string {
    return name ?? "none";
}
function scale(factor: number | null): number {
    if (factor === null) return -1;
    return factor * 2;
}
let found: number | undefined = find([1, 2, 3], 2);
const missing = find([1, 2, 3], 9);
console.log(found, missing, found === 2, missing === undefined, missing ?? 7, typeof missing);
found = undefined;
console.log(found, found === undefined, !found, label(), label("x"), scale(null), scale(4));
let flag: boolean | undefined;
console.log(flag, flag ? "yes" : "no");
flag = false;
console.log(flag, flag === false, String(flag));
function lookups(): string {
    const ages = new Map<string, number>([["a", 1]]);
    const stack: number[] = [4];
    const a = ages.get("a");
    const b = ages.get("b");
    const top = stack.pop();
    const none = stack.pop();
    return \`\${a} \${b} \${top} \${none} \${b ?? 0}\`;
}
console.log(lookups());
`;
    const { cpp } = compileIrSource(source, {
        fileName: "optional-primitives.ts",
    });
    assert.match(cpp, /std::optional<double>/);
    assert.match(cpp, /std::optional<std::string>/);
    const expected = nodeRun(source);
    assert.equal(expected.uncaught, undefined);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/optional-primitives", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});

test("holds an array, a map, a typed array and a closure that may be absent natively, as Node does", (t) => {
    const source = `
function evens(limit: number): number[] | undefined {
    if (limit <= 0) return undefined;
    const values: number[] = [];
    for (let i = 0; i < limit; i += 2) values.push(i);
    return values;
}
function total(values?: number[]): number {
    if (!values) return -1;
    let sum = 0;
    for (const value of values) sum += value;
    return sum;
}
let cache: Map<string, number> | null = null;
function lookup(key: string): number {
    if (cache === null) {
        cache = new Map<string, number>();
        cache.set("a", 1);
    }
    return cache.get(key) ?? 0;
}
function currentCache(): Map<string, number> | null {
    return cache;
}
let bytes: Uint8Array | undefined;
function byteAt(index: number): number {
    bytes ??= new Uint8Array([5, 6, 7]);
    return bytes[index]!;
}
let onDone: ((value: number) => number) | undefined;
function finish(value: number): number {
    return onDone ? onDone(value) : -1;
}
const some = evens(7);
const none = evens(0);
console.log(total(some), total(none), some?.length, none?.length, none === undefined);
console.log(lookup("a"), lookup("b"), byteAt(1), finish(2));
const offset = 3;
onDone = (value) => value + offset;
console.log(finish(2), some?.[1], none?.[1]);
class Pipeline {
    stages: number[];
    onDone: ((value: number) => number) | undefined;
    total: number;
    scale: number;
    constructor(count: number) {
        this.stages = evens(count) ?? [];
        this.total = total(this.stages);
        this.scale = this.measure();
    }
    measure(): number {
        return this.stages.length * 2;
    }
    finish(): number {
        return this.onDone?.(this.total) ?? -1;
    }
}
const pipeline = new Pipeline(9);
console.log(pipeline.finish(), pipeline.stages.length, pipeline.scale, currentCache()?.get("z") ?? 5, cache?.get("a"));
pipeline.onDone = (value) => value * offset;
console.log(pipeline.finish());
`;
    const { cpp } = compileIrSource(source, {
        fileName: "optional-natives.ts",
    });
    assert.match(cpp, /std::optional<bbl::js::Array<double>>/);
    assert.match(cpp, /std::optional<bbl::js::TypedArray</);
    assert.match(cpp, /std::optional<std::tuple<[^>]*>> f\d+_onDone/);
    // Fields the constructor stores before code could read them, calling
    // a method that reads only the ones stored, are native.
    assert.match(cpp, /double f\d+_total\{\};/);
    assert.match(cpp, /double f\d+_scale\{\};/);
    const expected = nodeRun(source);
    assert.equal(expected.uncaught, undefined);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/optional-natives", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});

test("holds literals of different keys in one native struct, a field absent where a literal lacks it, as Node does", (t) => {
    const source = `
interface Special {
    trigger: string;
    speed: number;
    key?: string;
    wait?: number;
}
const SPECIALS: Special[] = [
    { trigger: "push", speed: 2 },
    { trigger: "walk", speed: 4, key: "blue" },
    { trigger: "switch", speed: 8, wait: 3 },
];
function describe(special: Special): string {
    return \`\${special.trigger}:\${special.speed}:\${special.key ?? "none"}:\${special.wait ?? -1}\`;
}
for (const special of SPECIALS) console.log(describe(special), special.key === undefined);
type Shape = { kind: "circle"; radius: number } | { kind: "square"; side: number };
function area(shape: Shape): number {
    return shape.kind === "circle" ? shape.radius * shape.radius * 3 : shape.side * shape.side;
}
const shapes: Shape[] = [{ kind: "circle", radius: 2 }, { kind: "square", side: 3 }];
let sum = 0;
for (const shape of shapes) sum += area(shape);
console.log(sum);
interface Side {
    upper: string;
    lower: string;
    middle: string;
}
const sides: Side[] = [{ upper: "A", lower: "B", middle: "C" }];
for (const side of sides) {
    for (const slot of ["upper", "middle", "lower"] as const) if (side[slot] === "B") side[slot] = "Z";
    console.log(side.upper, side.middle, side.lower);
}
interface Opts {
    solid?: boolean;
    light?: number;
}
function def(name: string, opts: Opts = {}): string {
    return name + ":" + (opts.solid ?? true) + ":" + (opts.light ?? 0);
}
console.log(def("a"), def("b", { solid: false }), def("c", { light: 3 }));
const DELTAS: Record<"left" | "right", number[]> = { left: [-1, 0], right: [1, 2] };
function step(dir: "left" | "right"): number {
    const delta = DELTAS[dir];
    return delta[0]! * 10 + delta[1]!;
}
console.log(step("left"), step("right"));
const numbers = [5, 1, 4, 1, 3];
const sorted = numbers.slice().sort((a, b) => a - b);
console.log(sorted.join(","), numbers.join(","), sorted.length);
const byName = [
    { name: "b", n: 1 },
    { name: "a", n: 2 },
    { name: "b", n: 0 },
].sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
console.log(byName.map((each) => each.name + each.n).join(","));
`;
    const { cpp } = compileIrSource(source, {
        fileName: "literal-union.ts",
    });
    assert.match(cpp, /std::optional<std::string> f\d+_key\{\};/);
    assert.match(cpp, /std::optional<double> f\d+_radius\{\};/);
    // A defaulted parameter's literal is the struct of the literals given.
    assert.match(cpp, /std::optional<bbl::js::Ref<native_\d+>> l\d+_opts_in/);
    // A native array sorted in place by a comparator, stably.
    assert.match(cpp, /bbl::ir::native_sort\(/);
    // A struct read and written at a key its type names fields of.
    assert.match(cpp, /if \(\w+ == "upper"\) return \w+->f\d+_upper;/);
    assert.doesNotMatch(cpp, /make_object/);
    const expected = nodeRun(source);
    assert.equal(expected.uncaught, undefined);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/literal-union", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});

test("holds tuples read at constant indices as native structs, as Node does", (t) => {
    const source = `
type Spec = [number, number, string | null, boolean?];
const specs: Spec[] = [
    [0, 10, "Look"],
    [1, 10, null, true],
    [2, 4, "Chase"],
];
const states: { frame: number; tics: number; action: string | null; bright: boolean }[] = [];
for (const [frame, tics, action, bright] of specs) states.push({ frame, tics, action, bright: bright ?? false });
console.log(states.map((each) => \`\${each.frame}:\${each.tics}:\${each.action}:\${each.bright}\`).join(" "));
type Pair = [string, number];
const pairs: Pair[] = [["a", 1], ["b", 2]];
for (const pair of pairs) {
    pair[1] = pair[1] * 10 + 1;
    console.log(pair[0], pair[1], pair.length);
}
`;
    const { cpp } = compileIrSource(source, { fileName: "tuples.ts" });
    assert.match(cpp, /std::optional<std::string> f2_2\{\};/);
    assert.match(cpp, /std::optional<bool> f3_3\{\};/);
    assert.doesNotMatch(cpp, /make_array/);
    const expected = nodeRun(source);
    assert.equal(expected.uncaught, undefined);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/tuples", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});

test("spreads native arrays into array literals and pushes, as Node does", (t) => {
    const source = `
const base = [1, 2, 3];
const extra = [4, 5];
const joined = [0, ...base, ...extra, 6];
const copy = [...joined];
copy.push(...extra, 7);
copy.push(...copy);
console.log(joined.join(","), copy.join(","), copy.length, base.length);
type Vec3Tuple = readonly [number, number, number];
function scaledPoint(point: Vec3Tuple): [number, number, number] {
    return [-point[0] * 2, point[1] * 2, point[2] * 2];
}
const entries: { points: Vec3Tuple[] }[] = [{ points: [[1, 2, 3], [4, 5, 6]] }];
for (const entry of entries) {
    const scaled = entry.points.map(scaledPoint);
    console.log(scaled.length, scaled[1]![0], scaledPoint(entry.points[0]!)[2]);
}
function double(value: number): number {
    return value * 2;
}
console.log((JSON.parse("[1,2,3]") as number[]).map(double).join(","), [4, 5].map(double).join(","));
`;
    const { cpp } = compileIrSource(source, { fileName: "native-spread.ts" });
    assert.match(cpp, /bbl::ir::native_append\(/);
    assert.doesNotMatch(cpp, /make_array/);
    const expected = nodeRun(source);
    assert.equal(expected.uncaught, undefined);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/native-spread", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});

test("holds a struct that may be null or undefined as an optional reference, as Node does", (t) => {
    const source = `
interface Cached {
    width: number;
}
const walls = new Map<string, Cached | null>();
function getWall(name: string): Cached | null {
    const cached = walls.get(name);
    if (cached !== undefined) return cached;
    const result: Cached | null = name === "-" ? null : { width: name.length };
    walls.set(name, result);
    return result;
}
const first = getWall("ab");
const none = getWall("-");
const missing = walls.get("zz");
console.log(first?.width, none === null, getWall("ab")?.width, walls.size, missing === undefined, walls.get("-") === null, typeof missing);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "struct-null-undefined.ts",
    });
    assert.match(cpp, /std::optional<bbl::js::Ref<native_\d+>>/);
    assert.doesNotMatch(cpp, /make_object/);
    const expected = nodeRun(source);
    assert.equal(expected.uncaught, undefined);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/struct-null-undefined", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});

test("holds an array that may be null or undefined as an optional of an optional, as Node does", (t) => {
    const source = `
type V3 = [number, number, number];
interface Trace {
    normal: V3 | null;
    end?: V3;
}
function trace(hit: boolean): Trace {
    return hit ? { normal: [0, 1, 0], end: [1, 2, 3] } : { normal: null };
}
function pick(traces: Trace[], index: number): V3 | null | undefined {
    const found = traces[index];
    if (!found) return undefined;
    return found.normal;
}
const traces = [trace(true), trace(false)];
for (const index of [0, 1, 2]) {
    const normal = pick(traces, index);
    console.log(index, normal === null, normal === undefined, normal ? normal[1] : -1, traces[index]?.end?.[2] ?? -1, typeof normal);
}
`;
    const { cpp } = compileIrSource(source, {
        fileName: "array-null-undefined.ts",
    });
    assert.match(cpp, /std::optional<std::optional<bbl::js::Array<double>>>/);
    const expected = nodeRun(source);
    assert.equal(expected.uncaught, undefined);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/array-null-undefined", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});

test("holds nested function declarations that call themselves or one hoisted after them in cells, as Node does", (t) => {
    const source = `
function run(limit: number): string {
    const seen: string[] = [];
    const visit = (f: (n: number) => void, n: number): void => f(n);
    function even(n: number): void { seen.push("e" + n); if (n > 0) visit(odd, n - 1); }
    function odd(n: number): void { seen.push("o" + n); if (n > 0) visit(even, n - 1); }
    function countDown(n: number): void { seen.push("c" + n); if (n > 0) visit(countDown, n - 1); }
    even(limit);
    countDown(limit);
    return seen.join(",");
}
console.log(run(3), run(4));
`;
    const { cpp } = compileIrSource(source, {
        fileName: "hoisted-self-capture.ts",
    });
    for (const name of ["odd", "countDown"])
        assert.match(
            cpp,
            new RegExp(`auto l\\d+_${name} = bbl::js::make_ref<`),
        );
    const expected = nodeRun(source);
    assert.equal(expected.uncaught, undefined);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/hoisted-self-capture", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});

test("awaits an async function's native result through its coroutine's promise, as Node does", async (t) => {
    const source = `
interface Assets { name: string; count: number; tags: string[] }
async function delay(): Promise<void> { await Promise.resolve(); }
async function loadAssets(name: string): Promise<Assets> {
    await delay();
    return { name, count: name.length, tags: [name, "x"] };
}
async function total(assets: Assets): Promise<number> {
    try {
        await delay();
        return assets.count * 2;
    } finally {
        console.log("finally", assets.name);
    }
}
async function label(n: number): Promise<string> { return "n=" + n; }
async function held(): Promise<number> { return 7; }
let ticks = 0;
function tick(): number { ticks += 1; return ticks; }
async function scaled(assets: Assets, factor: number): Promise<number> { return assets.count * factor; }
async function main(): Promise<void> {
    const assets = await loadAssets("rock");
    const doubled = await total(assets);
    const pending = held();
    const text = await label(doubled);
    const seven = await pending;
    const product = await scaled({ name: "s", count: tick(), tags: [] }, tick() + ticks);
    console.log(assets.name, assets.tags.join("+"), doubled, text, seven, product);
}
void main();
console.log("started");
`;
    const { cpp } = compileIrSource(source, {
        fileName: "awaited-native.ts",
    });
    assert.match(
        cpp,
        /bbl::js::Promise<bbl::js::Ref<native_\d+>> f\d+_loadAssets_async\(/,
    );
    assert.match(cpp, /bbl::js::Promise<double> f\d+_total_async\(/);
    assert.match(cpp, /bbl::js::Promise<std::string> f\d+_label_async\(/);
    assert.match(cpp, /bbl::ir::Value f\d+_held\(/);
    // Arguments evaluated into temporaries first: the coroutine's promise.
    assert.match(cpp, /co_await \[&\]\(\) -> bbl::js::Promise<double> \{/);
    const expected = await nodeSettled(source);
    assert.equal(expected.uncaught, undefined);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/awaited-native", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});

test("holds sets of strings and numbers natively, iterated live, as Node does", (t) => {
    const source = `
const CODES = new Set(["KeyA", "ArrowLeft"]);
const keysDown = new Set<string>();
function anyDown(codes: Set<string>): boolean {
    for (const code of codes) if (keysDown.has(code)) return true;
    return false;
}
class Tracker {
    readonly seen = new Set<number>([2, 3]);
    mark(n: number): boolean {
        const had = this.seen.has(n);
        this.seen.add(n);
        return had;
    }
}
const tracker = new Tracker();
console.log(anyDown(CODES), tracker.mark(3), tracker.mark(5), tracker.seen.size);
keysDown.add("ArrowLeft").add("Space");
console.log(anyDown(CODES), keysDown.size, keysDown.delete("Space"), keysDown.delete("Space"));
const live = new Set<number>([1, 2, 3]);
const visited: number[] = [];
for (const n of live) {
    visited.push(n);
    if (n === 1) { live.delete(2); live.add(4); }
}
console.log(visited.join(","), live.size);
keysDown.clear();
console.log(anyDown(CODES), keysDown.size);
const listed: string[] = [...CODES, "Space"];
const mixed = [...live, "end"];
console.log(listed.join("|"), mixed.length, typeof mixed[0]);
`;
    const { cpp } = compileIrSource(source, { fileName: "native-sets.ts" });
    assert.match(cpp, /bbl::js::Set<std::string>/);
    assert.match(cpp, /bbl::js::Set<double>/);
    assert.doesNotMatch(cpp, /"has"|"add"|"delete"/);
    const expected = nodeRun(source);
    assert.equal(expected.uncaught, undefined);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/native-sets", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});

test("iterates a native map's entries as key and value copies, and its keys and values, live, as Node does", (t) => {
    const source = `
interface Batch { readonly name: string; count: number }
const batches = new Map<string, Batch>();
function add(name: string): void {
    const found = batches.get(name);
    if (found) found.count++;
    else batches.set(name, { name, count: 1 });
}
for (const name of ["wall", "floor", "wall", "sky"]) add(name);
const lines: string[] = [];
for (const [key, batch] of batches) {
    batches.set(key, { name: key, count: batch.count * 10 });
    if (key === "wall") batches.set("late", { name: "late", count: 7 });
    lines.push(key + "=" + batch.count);
}
console.log(lines.join(","), batches.get("wall")!.count, batches.size);
const counts: number[] = [];
for (const batch of batches.values()) counts.push(batch.count);
const names: string[] = [];
for (const name of batches.keys()) names.push(name);
console.log(counts.join(","), names.join(","));
const scores = new Map<number, number>();
scores.set(3, 30);
scores.set(1, 10);
let total = 0;
for (const [id, score] of scores) {
    if (id === 3) scores.delete(1);
    total += id * score;
}
console.log(total, scores.size);
`;
    const { cpp } = compileIrSource(source, { fileName: "map-entries.ts" });
    assert.match(cpp, /bbl::js::Map<std::string, bbl::js::Ref<native_\d+>>/);
    assert.match(cpp, /std::pair<std::string, bbl::js::Ref<native_\d+>>/);
    assert.doesNotMatch(cpp, /bbl::ir::(map_get|map_set|iterate)\(/);
    const expected = nodeRun(source);
    assert.equal(expected.uncaught, undefined);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/map-entries", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});

test("tests a logical over a native object and its typed array as a truth value, keeping both native, as Node does", (t) => {
    const source = `
interface Mip { readonly name: string; readonly indices: Uint8Array | null }
const mips: Mip[] = [];
for (const name of ["wall", "sky1", "sky2"])
    mips.push({ name, indices: name === "sky1" ? null : new Uint8Array([1, 2, name.length]) });
const sky = mips.findIndex((m) => m && m.name.startsWith("sky") && m.indices);
let total = 0;
for (const m of mips) {
    if (m && m.indices && m.indices.length > 2) total += m.indices[2]!;
    if (!(m.indices || m.name)) total = -1;
}
console.log(sky, total, mips.some((m) => m.indices && m.indices[0] === 1));
`;
    const { cpp } = compileIrSource(source, { fileName: "tested-logicals.ts" });
    assert.match(cpp, /bbl::js::TypedArray<std::uint8_t>/);
    assert.match(cpp, /bbl::js::Ref<native_\d+>/);
    const expected = nodeRun(source);
    assert.equal(expected.uncaught, undefined);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/tested-logicals", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});

test("takes a native array parameter its function only reads by reference, as Node does", (t) => {
    const source = `
function sum(values: number[]): number {
    let total = 0;
    for (let i = 0; i < values.length; i++) total += values[i]!;
    for (const v of values) total += v;
    return total;
}
function fill(values: number[]): void {
    values[0] = 7;
    values.push(sum(values));
}
const xs = [1, 2, 3];
fill(xs);
console.log(sum(xs), xs.join(","));
`;
    const { cpp } = compileIrSource(source, { fileName: "read-only-array.ts" });
    assert.match(
        cpp,
        /f\d+_sum\(\[\[maybe_unused\]\] const bbl::js::Array<double>& /,
    );
    assert.match(
        cpp,
        /f\d+_fill\(\[\[maybe_unused\]\] bbl::js::Array<double> /,
    );
    const expected = nodeRun(source);
    assert.equal(expected.uncaught, undefined);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/read-only-array", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});

test("holds an empty literal its type keys by strings as a native dictionary, as Node does", (t) => {
    const source = `
type Entity = Record<string, string>;
function parse(text: string): Entity[] {
    const entities: Entity[] = [];
    for (const line of text.split(";")) {
        const entity: Entity = {};
        for (const pair of line.split(",")) {
            const [key, value] = pair.split("=");
            if (key) entity[key] = value ?? "";
        }
        entities.push(entity);
    }
    return entities;
}
const entities = parse("classname=light,2=two,origin=0 0 1,1=one;classname=door");
const first = entities[0]!;
const keys: string[] = [];
for (const key in first) keys.push(key);
console.log(keys.join("|"), first.classname, first["origin"], first.missing === undefined);
console.log("origin" in first, "toString" in first, "speed" in first, delete first.origin, "origin" in first);
first.speed = "10";
const counts: { [name: string]: number } = {};
for (const entity of entities) {
    const name = entity.classname!;
    counts[name] = (name in counts ? counts[name]! : 0) + 1;
}
console.log(counts.light, counts.door, first.speed);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "native-dictionaries.ts",
    });
    assert.match(cpp, /bbl::js::Dictionary<std::string, std::string>/);
    assert.match(cpp, /bbl::js::Dictionary<std::string, double>/);
    const expected = nodeRun(source);
    assert.equal(expected.uncaught, undefined);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/native-dictionaries", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});

test("holds a property its type declares, which a store adds after the literal is made, in the literal's struct, as Node does", (t) => {
    const source = `
interface Match {
    name: string;
    count: number;
    preparedKey?: string | null;
    weight?: number;
}
const matches: Match[] = [];
for (const name of ["a", "b"]) matches.push({ name, count: name.length });
function describe(match: Match): string {
    return \`\${match.name}:\${match.preparedKey === undefined ? "none" : String(match.preparedKey)}:\${match.weight ?? -1}\`;
}
console.log(matches.map(describe).join(" "));
matches[0]!.preparedKey = "key-a";
matches[1]!.preparedKey = null;
matches[1]!.weight = 2;
console.log(matches.map(describe).join(" "));
matches[0]!.preparedKey = undefined;
console.log(matches.map(describe).join(" "), matches[1]!.weight! + matches[0]!.count);
const SOURCES = [{ key: "road", size: 2 }, { key: "curve", size: 3 }] as const;
const sizes = {} as Record<(typeof SOURCES)[number]["key"], number>;
for (const source of SOURCES) sizes[source.key] = source.size;
console.log(sizes.road * 10 + sizes.curve);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "added-properties.ts",
    });
    assert.doesNotMatch(cpp, /bbl::ir::make_object/);
    const expected = nodeRun(source);
    assert.equal(expected.uncaught, undefined);
    // Its keys read: the literal stays dynamic, its keys those Node lists.
    const keyed = `${source}console.log(Object.keys(matches[0]!).join(","), Object.keys(matches[1]!).join(","));\n`;
    const dynamic = compileIrSource(keyed, { fileName: "added-keys.ts" }).cpp;
    assert.match(dynamic, /bbl::ir::make_object/);
    const keys = nodeRun(keyed);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/added-properties", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
            runGeneratedProgram(native!, "ir-emit/added-keys", dynamic, {
                expectedOutput: keys.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});

test("copies a native struct's fields into a literal spreading it, skipping the fields its literals lack, and lists a struct's or dictionary's values, as Node does", (t) => {
    const source = `
interface Vec3 { x: number; y: number; z: number }
interface Frame { dir: Vec3; up: Vec3 }
function frameAt(t: number): Frame {
    return { dir: { x: t, y: 0, z: 1 }, up: { x: 0, y: 1, z: t } };
}
const frame = frameAt(2);
const state = { velocity: 0, direction: { ...frame.dir }, up: { ...frame.up, z: 5 } };
state.direction.x += 1;
const merged = { x: -1, ...frame.up, y: 9 };
console.log(frame.dir.x, state.direction.x, state.up.z, frame.up.z, merged.x, merged.y, merged.z);
const sizes = { 2: 20, small: 1, 1: 10, large: 3 };
let total = 0;
for (const size of Object.values(sizes)) total = total * 10 + size;
const named: Record<string, number> = {};
named.b = 2;
named["10"] = 7;
named.a = 1;
console.log(total, Object.values(named).join(","));
interface Info { id: string; radius: number; height: number; flags: number; sound?: string }
function mob(p: Partial<Info> & { id: string }): Info {
    return { radius: 20, height: 56, flags: 0, ...p };
}
const infos = [mob({ id: "a", radius: 16 }), mob({ id: "b", flags: 3, sound: "s" }), mob({ id: "c" })];
for (const info of infos) console.log(info.id, info.radius, info.height, info.flags, info.sound ?? "-");
`;
    const { cpp } = compileIrSource(source, { fileName: "struct-spreads.ts" });
    assert.doesNotMatch(cpp, /bbl::ir::define_spread|bbl::ir::make_object/);
    assert.match(cpp, /bbl::ir::record_values/);
    // A field a spread copies holds its object's field's kind.
    assert.match(cpp, /double f\d+_radius\{\}/);
    const expected = nodeRun(source);
    assert.equal(expected.uncaught, undefined);
    // A spread source a store gives undefined: its absence is no "not set".
    const undefinedStored = `${source}const reset = mob({ id: "d", radius: undefined });\nconsole.log(reset.radius === undefined, reset.height);\n`;
    const dynamic = compileIrSource(undefinedStored, {
        fileName: "struct-spreads-undefined.ts",
    }).cpp;
    assert.match(dynamic, /bbl::ir::define_spread/);
    const undefinedExpected = nodeRun(undefinedStored);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/struct-spreads", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
            runGeneratedProgram(
                native!,
                "ir-emit/struct-spreads-undefined",
                dynamic,
                {
                    expectedOutput: undefinedExpected.stdout,
                    flags: OBSERVE_CONSOLE_FLAGS,
                },
            );
        },
    );
});

test("spreads a native number array into Math.min and Math.max, and a native array into splice, as Node does", (t) => {
    const source = `
interface Cell { gx: number; gz: number }
function center(loop: readonly Cell[]): number {
    const xs = loop.map((c) => c.gx);
    return (Math.min(...xs) + Math.max(...xs)) / 2;
}
const none: number[] = [];
console.log(center([{ gx: 3, gz: 0 }, { gx: -1, gz: 0 }, { gx: 7, gz: 0 }]), Math.min(...none), Math.max(...none), Object.is(Math.max(...[-0, 0]), 0), Object.is(Math.min(...[0, -0]), -0));
const records = [1, 2, 3, 4, 5];
const removed = [2, 4];
const taken = records.splice(0, records.length, ...records.filter((record) => !removed.includes(record)));
console.log(records.join(","), taken.length);
`;
    const { cpp } = compileIrSource(source, { fileName: "array-spreads.ts" });
    assert.match(cpp, /bbl::ir::native_extremum/);
    assert.match(cpp, /bbl::ir::native_splice_spread/);
    const expected = nodeRun(source);
    assert.equal(expected.uncaught, undefined);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/array-spreads", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});

test("awaits a static async method's native result, its class read only as the receiver of its static calls, as Node does", async (t) => {
    const source = `
class Hud {
    readonly palette: Uint8Array;
    private constructor(palette: Uint8Array) { this.palette = palette; }
    static async create(palette: Uint8Array): Promise<Hud> {
        await Promise.resolve();
        return new Hud(palette);
    }
    total(): number { let sum = 0; for (let i = 0; i < this.palette.length; i++) sum += this.palette[i]!; return sum; }
}
async function main(): Promise<void> {
    const hud = await Hud.create(new Uint8Array([1, 2, 3]));
    console.log(hud.total());
}
void main();
`;
    const { cpp } = compileIrSource(source, {
        fileName: "static-async.ts",
    });
    assert.match(
        cpp,
        /bbl::js::Promise<bbl::js::Ref<native_\d+>> f\d+_Hud_create_async\(/,
    );
    const expected = await nodeSettled(source);
    assert.equal(expected.uncaught, undefined);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/static-async", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});

test("runs an async method's coroutine on its own copy of its receiver, which outlives the call's argument, as Node does", async (t) => {
    const source = `
class Counter {
    count = 0;
    async bump(): Promise<void> {
        await Promise.resolve();
        this.count += 1;
        console.log(this.count);
    }
}
void new Counter().bump();
`;
    const { cpp } = compileIrSource(source, { fileName: "async-receiver.ts" });
    assert.match(
        cpp,
        /f\d+_Counter_bump_async\(\[\[maybe_unused\]\] bbl::js::Ref<native_\d+> self\)/,
    );
    const expected = await nodeSettled(source);
    assert.equal(expected.uncaught, undefined);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/async-receiver", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});

test("moves a typed array's run within it, overlapping either way, as Node does", (t) => {
    const source = `
const colors = new Float32Array([1, 2, 3, 4, 5, 6, 7, 8]);
console.log(colors.copyWithin(0, 4, 8).join());
const bytes = new Uint8Array([1, 2, 3, 4, 5]);
bytes.copyWithin(1, 0);
console.log(bytes.join());
bytes.copyWithin(0, 2, 4);
console.log(bytes.join());
console.log(new Int16Array([1, 2, 3, 4]).copyWithin(-1, -3, -2).join());
`;
    const { cpp } = compileIrSource(source, {
        fileName: "typed-copy-within.ts",
    });
    const expected = nodeRun(source);
    assert.equal(expected.uncaught, undefined);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/typed-copy-within", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});

test("constructs an AggregateError of its iterable's errors, message and cause", (t) => {
    const source = `
const first = new Error("first");
const aggregate = new AggregateError(new Set([first, "second"]), "both failed", { cause: first });
console.log(aggregate instanceof AggregateError, aggregate instanceof Error, aggregate.name, aggregate.message);
console.log(aggregate.errors.length, aggregate.errors[0] === first, aggregate.errors[1], aggregate.cause === first);
console.log(Object.keys(aggregate).length);
try {
    new AggregateError(1 as unknown as Iterable<unknown>);
} catch (error) {
    console.log(error instanceof TypeError);
}
`;
    const { cpp } = compileIrSource(source, {
        fileName: "aggregate-error.ts",
    });
    const expected = nodeRun(source);
    assert.equal(expected.uncaught, undefined);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/aggregate-error", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});

test("reads a buffer through a DataView and decodes its bytes through a TextDecoder", (t) => {
    const source = `
const bytes = new Uint8Array([0x50, 0x4b, 0x05, 0x06, 0x68, 0xc3, 0xa9, 0x21]);
const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
console.log(view.getUint32(0, true), view.getUint32(0), view.getUint16(2, true), view.getInt8(5), view.byteLength);
const decoder = new TextDecoder();
console.log(decoder.decode(bytes.subarray(4, 8)));
try {
    view.getUint32(6, true);
} catch (error) {
    console.log(error instanceof RangeError);
}
`;
    const { cpp, manifest } = compileIrSource(source, {
        fileName: "web-data.ts",
    });
    assert.match(cpp, /#include <bblite\/ir_web\.hpp>/);
    // A fresh Node context has no TextDecoder: what Node prints, written out.
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/web-data", cpp, {
                expectedOutput: "101010256 1347093766 1541 -61 8\nhé!\ntrue\n",
                // The HostObject slot its features reach (platform:web-objects).
                flags: [
                    ...OBSERVE_CONSOLE_FLAGS,
                    ...irRuntimeMacroFlags(manifest.features),
                ],
            });
        },
    );
});

test("reads a DOMRect's origin, size and edges through its prototype, and writes its origin", (t) => {
    const source = `
const rect = new DOMRect(1, 2, -3, 4);
console.log(rect.x, rect.left, rect.right, rect.top, rect.bottom, rect.width);
console.log(JSON.stringify(rect), Object.keys(rect).length);
rect.x = 5;
console.log(rect.left, rect.right);
const empty = new DOMRect();
console.log(empty.width, empty.bottom);
`;
    const { cpp, manifest } = compileIrSource(source, {
        fileName: "web-rect.ts",
    });
    assert.match(cpp, /#include <bblite\/ir_web\.hpp>/);
    assert.ok(manifest.features.includes("platform:web-objects"));
    // A Node context has no DOMRect: what a browser prints, written out.
    return t.test(
        "generated C++ prints what a browser prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/web-rect", cpp, {
                expectedOutput:
                    '1 -2 1 2 6 -3\n{"x":1,"y":2,"width":-3,"height":4,"top":2,"right":1,"bottom":6,"left":-2} 0\n2 5\n0 0\n',
                flags: [
                    ...OBSERVE_CONSOLE_FLAGS,
                    ...irRuntimeMacroFlags(manifest.features),
                ],
            });
        },
    );
});

test("formats a number through an Intl.NumberFormat of a locale, the platform's formatter", () => {
    const { cpp, manifest } = compileIrSource(
        `function formatCount(value: number): string {
    return new Intl.NumberFormat("en-US").format(value);
}
console.log(formatCount(1234567));
`,
        { fileName: "intl-number-format.ts" },
    );
    assert.ok(manifest.features.includes("data:locale"));
    assert.match(
        cpp,
        /bbl::pal::number_format_format\(bbl::ir::unbox_engine<bbl::pal::NumberFormat>\(bbl::ir::box_engine\(bbl::pal::make_number_format\(bbl::pal::requested_locales\(std::string\("en-US"\)\), bbl::pal::NumberFormatOptions\{\}\)\), "an Intl\.NumberFormat"\), l\d+_value\)/,
    );
});

test("aborts an AbortController's signal, one object on every read, its reason the AbortError", (t) => {
    const source = `
const abort = new AbortController();
const signal = abort.signal;
console.log(signal.aborted, signal === abort.signal, signal.reason);
abort.abort();
console.log(signal.aborted, signal.reason.name);
try {
    signal.throwIfAborted();
} catch (error) {
    console.log("threw", (error as Error).name);
}
`;
    const { cpp, manifest } = compileIrSource(source, {
        fileName: "web-abort.ts",
    });
    assert.match(cpp, /bbl::ir::make_abort_controller\(\)/);
    assert.ok(manifest.features.includes("platform:web-objects"));
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/web-abort", cpp, {
                expectedOutput:
                    "false true undefined\ntrue AbortError\nthrew AbortError\n",
                flags: [
                    ...OBSERVE_CONSOLE_FLAGS,
                    ...irRuntimeMacroFlags(manifest.features),
                ],
            });
        },
    );
});

test("reads and writes a URL's components and query, and a FormData's entries by name", (t) => {
    const source = `
const url = new URL("https://example.com/a/b?x=1#h");
url.search = "?y=2";
console.log(url.href, url.pathname, url.searchParams.get("y"), url.origin, url.searchParams === url.searchParams);
const data = new FormData();
data.append("a", "1");
data.append("a", "2");
data.set("b", "3");
console.log(data.get("a"), data.getAll("a").length, data.has("b"), data.get("z"));
data.delete("a");
console.log(data.has("a"));
`;
    const { cpp, manifest } = compileIrSource(source, {
        fileName: "web-url.ts",
    });
    assert.match(cpp, /#include <bblite\/ir_web\.hpp>/);
    assert.ok(manifest.features.includes("platform:web-objects"));
    return t.test(
        "generated C++ prints what a browser prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/web-url", cpp, {
                expectedOutput:
                    "https://example.com/a/b?y=2#h /a/b 2 https://example.com true\n1 2 true null\nfalse\n",
                flags: [
                    ...OBSERVE_CONSOLE_FLAGS,
                    ...irRuntimeMacroFlags(manifest.features),
                ],
            });
        },
    );
});

test("stringifies an object as its toJSON returns for its key, a member returning undefined skipped", (t) => {
    const source = `
class Point {
    x: number;
    constructor(x: number) {
        this.x = x;
    }
    toJSON(key: string): { at: string; x: number } {
        return { at: key, x: this.x };
    }
}
const skip = { toJSON: (): undefined => undefined };
console.log(JSON.stringify({ p: new Point(1), list: [new Point(2)], skip, d: new Date(0) }));
console.log(JSON.stringify(new Point(3)));
`;
    const { cpp, manifest } = compileIrSource(source, {
        fileName: "to-json.ts",
    });
    assert.ok(manifest.features.includes("data:json-to-json"));
    // A plain record's stringify reaches no toJSON step.
    assert.ok(
        !compileIrSource("console.log(JSON.stringify({ a: [1, 'b'] }));", {
            fileName: "plain-json.ts",
        }).manifest.features.includes("data:json-to-json"),
    );
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/to-json", cpp, {
                expectedOutput:
                    '{"p":{"at":"p","x":1},"list":[{"at":"0","x":2}],"d":"1970-01-01T00:00:00.000Z"}\n{"at":"","x":3}\n',
                flags: [
                    ...OBSERVE_CONSOLE_FLAGS,
                    ...irRuntimeMacroFlags(manifest.features),
                ],
            });
        },
    );
});

test("a frozen object or array refuses every write path with a TypeError, as the compiled (strict) code runs", (t) => {
    const source = `
const object = Object.freeze({ a: 1 });
const array = Object.freeze([3, 1, 2]);
function attempt(label: string, run: () => unknown): void {
    try {
        console.log(label, "returned", String(run()));
    } catch (error) {
        console.log(label, "threw", (error as Error).name);
    }
}
// The compiler's code is strict: an assignment or a delete that fails throws.
attempt("object store", () => {
    (object as { a: number }).a = 2;
    return object.a;
});
attempt("object add", () => {
    (object as unknown as Record<string, number>).b = 3;
    return Object.keys(object).join();
});
attempt("object delete", () => delete (object as { a?: number }).a);
attempt("element store", () => {
    (array as number[])[0] = 9;
    return array.join();
});
attempt("length store", () => {
    (array as number[]).length = 0;
    return array.length;
});
// The array methods throw in any mode.
attempt("push", () => (array as number[]).push(4));
attempt("push spread", () => (array as number[]).push(...[4, 5]));
attempt("pop", () => (array as number[]).pop());
attempt("shift", () => (array as number[]).shift());
attempt("unshift", () => (array as number[]).unshift(0));
attempt("splice", () => (array as number[]).splice(0, 1));
attempt("sort", () => (array as number[]).sort().join());
attempt("reverse", () => (array as number[]).reverse().join());
attempt("fill", () => (array as number[]).fill(0).join());
attempt("frozen", () => Object.isFrozen(array) && Object.isFrozen(object) && !Object.isFrozen({}));
// One store site writes a plain object, then its frozen twin of one shape.
const plain = { a: 1 };
const twin = Object.freeze({ a: 1 });
for (const each of [plain, twin, plain])
    attempt("cached store", () => {
        (each as { a: number }).a = 5;
        return each.a;
    });
// A class body, a "use strict" function: strict in any file.
class Writer {
    static write(target: { a: number }): number {
        target.a = 7;
        return target.a;
    }
}
attempt("class store", () => Writer.write(object as { a: number }));
function strictStore(target: number[]): number {
    "use strict";
    target[0] = 1;
    return target[0]!;
}
attempt("strict element", () => strictStore(array as number[]));
function strictDelete(target: { a?: number }): boolean {
    "use strict";
    return delete target.a;
}
attempt("strict delete", () => strictDelete(object as { a?: number }));
`;
    const { cpp } = compileIrSource(source, { fileName: "frozen.ts" });
    const expected = nodeRun(source);
    assert.equal(expected.uncaught, undefined);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/frozen", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});

test("a return, break or continue goes through the finally blocks it leaves, which can override it", async (t) => {
    const source = `
const order: string[] = [];
function value(n: number): number {
    try {
        if (n > 0) return n * 10;
        order.push("no return");
    } finally {
        order.push("finally " + n);
    }
    return -1;
}
function nested(): string {
    try {
        try {
            return "inner";
        } finally {
            order.push("inner finally");
        }
    } finally {
        order.push("outer finally");
    }
}
function overridden(): number {
    try {
        return 1;
    } finally {
        return 2;
    }
}
function swallowed(): string {
    for (;;) {
        try {
            throw new Error("lost");
        } finally {
                break;
        }
    }
    return "after break";
}
function caught(): number {
    try {
        throw new Error("x");
    } catch {
        return 3;
    } finally {
        order.push("after catch");
    }
}
function sideEffect(): void {
    try {
        return;
    } finally {
        order.push("void finally");
    }
}
let walk = "";
outer: for (let i = 0; i < 3; i++) {
    try {
        for (let j = 0; j < 3; j++) {
            try {
                if (j === 1) continue;
                if (i === 1) continue outer;
                if (i === 2) break outer;
                walk += i + "" + j + " ";
            } finally {
                walk += "f" + j + " ";
            }
        }
    } finally {
        walk += "F" + i + " ";
    }
}
console.log(value(2), value(0), nested(), overridden(), swallowed(), caught());
sideEffect();
console.log(walk);
console.log(order.join(", "));
`;
    const { cpp } = compileIrSource(source, { fileName: "completions.ts" });
    const expected = nodeRun(source);
    assert.equal(expected.uncaught, undefined);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/completions", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});

test("regular expressions test, replace and construct as JavaScript does", (t) => {
    const source = `
const words = /b(an)+a/i;
console.log(words.test("BANANA"), words.test("apple"), words.source, words.flags, words.global);
console.log(String(/a\\/b/g), typeof words, words instanceof RegExp);
const global = /o/g;
console.log(global.test("foo"), global.lastIndex, global.test("foo"), global.lastIndex, global.test("foo"), global.lastIndex);
global.lastIndex = 0;
console.log("hello world".replace(/o/g, "0"), "abc".replace(/(b)/, "[$1]"));
console.log("abc".replace(/b/g, (match: string) => match.toUpperCase()));
console.log("a1b22c".replace(/(\\d+)/g, (match: string, digits: string, offset: number) => "<" + digits.length + "@" + offset + ">"));
console.log("aba".replace("a", (match: string, offset: number) => match + offset));
const sources = ["(b)"];
sources.push("(c)");
let text = "abc";
for (const pattern of sources) text = text.replace(new RegExp(pattern, "g"), (match: string, group: string) => group.toUpperCase());
console.log(text, new RegExp("x", "i").test("X"), String(new RegExp("")));
try {
    "aa".replaceAll(/a/, "b");
} catch (error) {
    console.log((error as Error).name);
}
`;
    const { cpp } = compileIrSource(source, { fileName: "regexps.ts" });
    const expected = nodeRun(source);
    assert.equal(expected.uncaught, undefined);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/regexps", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});

test("dates keep their time value and UTC fields as JavaScript does", (t) => {
    const source = `
const epoch = new Date(5);
const copy = new Date(epoch);
console.log(epoch.getTime(), copy.getTime(), copy !== epoch, epoch instanceof Date, typeof epoch);
console.log(JSON.stringify({ when: epoch, never: new Date(NaN) }));
console.log(epoch, [new Date(NaN)]);
console.log(+epoch, epoch.valueOf() < Date.now(), copy.setTime(8.64e15 + 1), copy.getTime());
const shape: { getTime(): number; toISOString(): string } = epoch;
console.log(shape.getTime(), shape.toISOString());
try {
    new Date(NaN).toISOString();
} catch (error) {
    console.log((error as Error).name);
}
const stamp = Date.now;
console.log(stamp() > 1e12);
`;
    const { cpp } = compileIrSource(source, { fileName: "dates.ts" });
    const expected = nodeRun(source);
    assert.equal(expected.uncaught, undefined);
    // Local time is the platform's: its forms refuse at their site.
    for (const [use, detail] of [
        [
            'new Date("2020-01-01")',
            "A Date parsed from a string reads local time, which is not spelled yet.",
        ],
        [
            "new Date(2020, 1)",
            "A Date of calendar fields reads them in local time, which is not spelled yet.",
        ],
        [
            "new Date(5).getFullYear()",
            "The library operation Date.prototype.getFullYear is not spelled yet.",
        ],
    ] as const)
        assert.throws(
            () =>
                compileIrSource(`console.log(${use});`, {
                    fileName: "local-dates.ts",
                }),
            (error: unknown) =>
                error instanceof CompileError && error.detail === detail,
        );
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/dates", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});

test("generators run lazily, delegate and close their iterations as JavaScript does", (t) => {
    const source = `
const log: string[] = [];
function* count(limit: number, step = log.push("default")): Generator<number> {
    try {
        for (let i = 0; i < limit; i += step) yield i;
    } finally {
        log.push("closed " + limit);
    }
}
const lazy = count(3);
log.push("made");
console.log(log.join(), lazy.next().value, lazy.next().value);
console.log(JSON.stringify(lazy.return(7)), JSON.stringify(lazy.next()), log.join());
function* outer(): Generator<number | undefined> {
    yield* count(2);
    yield;
    yield* [5, 6];
}
console.log([...outer()].join("|"));
for (const value of outer()) if (value === 1) break;
console.log(log.join());
try {
    Array.from(count(4), (value: number) => {
        if (value > 0) throw new Error("mapper");
        return value;
    });
} catch (error) {
    console.log((error as Error).message, log.at(-1));
}
const failure = new Error("close");
function* broken(): Generator<number> {
    try { yield 1; } finally { throw failure; }
}
function* nested(): Generator<number> {
    for (const value of broken()) yield value;
}
const inner = nested();
inner.next();
try { inner.return(undefined); } catch (error) { console.log(error === failure); }
`;
    const { cpp } = compileIrSource(source, { fileName: "generators.ts" });
    const expected = nodeRun(source);
    assert.equal(expected.uncaught, undefined);
    for (const [use, detail] of [
        [
            "function* g(): Generator<number, number> { yield 1; return 2; }\nconsole.log([...g()]);",
            "A generator's return value (its done result's value) is not spelled yet.",
        ],
        [
            "function* g(): Generator<number, void, number> { const x = yield 1; console.log(x); }\nconsole.log([...g()]);",
            "The value of a yield (what next(v) passes in) is not spelled yet.",
        ],
        [
            "async function* g(): AsyncGenerator<number> { yield 1; }\nconsole.log(typeof g);",
            "An async generator function is not spelled yet.",
        ],
    ] as const)
        assert.throws(
            () => compileIrSource(use, { fileName: "generator-refusals.ts" }),
            (error: unknown) =>
                error instanceof CompileError && error.detail === detail,
        );
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/generators", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});

test("console methods run their arguments, also called through a value", (t) => {
    const source = `
let n = 0;
function next(): number {
    return ++n;
}
console.error("e", next());
console.warn(next());
console.info(next(), next());
console.debug();
const report = console.error;
report(next());
[next()].forEach(console.warn);
console.log(n);
`;
    const { cpp } = compileIrSource(source, { fileName: "console-erased.ts" });
    const expected = nodeRun(source);
    assert.equal(expected.uncaught, undefined);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/console-erased", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});

test("a product build of a console program writes nothing, its arguments still run", (t) => {
    const source = `
let n = 0;
console.log("written only where observed", ++n);
const log = console.log;
log(++n);
if (n !== 2) throw new Error("arguments " + n);
`;
    const { cpp } = compileIrSource(source, { fileName: "console-product.ts" });
    assert.ok(!cpp.includes("BBL_IR_OBSERVE_CONSOLE"), cpp);
    return t.test("runs natively", { skip: !native }, () => {
        runGeneratedProgram(native!, "ir-emit/console-product", cpp, {
            expectedOutput: "",
        });
    });
});

test("a store to a library global's member that no stage consumed refuses at its site", () => {
    for (const [source, detail] of [
        [
            "Math.random = () => 0.5;\nconsole.log(Math.random());",
            "A store to the library's 'Math.random' is not spelled yet.",
        ],
        [
            "globalThis.fetch = () => Promise.reject(new Error('x'));",
            "A store to the library's 'globalThis.fetch' is not spelled yet.",
        ],
    ] as const)
        assert.throws(
            () => compileIrSource(source, { fileName: "library-store.ts" }),
            (error: unknown) =>
                error instanceof CompileError &&
                error.detail === detail &&
                error.line === 1 &&
                error.column === 1,
        );
});

test("emission refuses what it does not spell at the IR node's site", () => {
    const source = `
async function* wait(): AsyncGenerator<number> { yield 1; }
const value = Math.cbrt(8);
const later = Date();
`;
    const b = new IrBuilder("refusals", source);
    const later = b.local(b.entry, "later");
    const date = b.nodes(ts.isCallExpression)[1]!;
    b.entry.body.statements.push(
        b.declare(later, {
            ...b.intrinsic("Date", later.type, undefined),
            node: date,
        }),
    );
    const storage = analyzeStorage(b.program(), b.checker);
    assert.throws(
        () => emitProgram(b.program(), storage),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail ===
                "Date called without new is the local time as a string, which is not spelled yet." &&
            error.line === 4 &&
            error.column === 15,
    );
    b.entry.body.statements.length = 0;
    b.named("wait");
    assert.throws(
        () => emitProgram(b.program(), storage),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail ===
                "An async generator function is not spelled yet." &&
            error.line === 2,
    );
});

test("an unreachable object cycle is collected", { skip: !native }, () => {
    const output = runGeneratedProgram(
        native!,
        "ir-emit/cycles",
        `#include <bblite/ir_runtime.hpp>

int main() {
    {
        bbl::ir::PropertyCache cache;
        const auto a = bbl::ir::make_object(bbl::ir::Shape::literal({}), {});
        const auto b = bbl::ir::make_object(bbl::ir::Shape::literal({}), {});
        bbl::ir::set(a, "next", b, cache);
        bbl::ir::set(b, "next", a, cache);
        // Objects adding the same properties in the same order share their shapes.
        const bool shared = (*a.get_if<bbl::ir::ObjectRef>())->shape == (*b.get_if<bbl::ir::ObjectRef>())->shape;
        std::printf("%d %zu ", shared ? 1 : 0, bbl::js::managed_node_count());
    }
    bbl::js::collect_cycles();
    std::printf("%zu\\n", bbl::js::managed_node_count());
}
`,
    );
    assert.equal(output.replaceAll("\r\n", "\n"), "1 2 0\n");
});

test(
    "an engine operation's typed-array argument shares the value's buffer, of its element type",
    { skip: !native },
    () => {
        const output = runGeneratedProgram(
            native!,
            "ir-emit/typed-array-bridge",
            `#include <bblite/ir_runtime.hpp>
#include <cstdio>

int main() {
    const auto values = bbl::ir::make_typed<float>(bbl::ir::Value(bbl::js::Array<bbl::ir::Value>{bbl::ir::Value(1.0), bbl::ir::Value(2.0)}));
    auto typed = bbl::ir::typed_array<float>(values, "setEffectUniforms");
    // The native call's vector is the value's own storage.
    const std::vector<float>& uniforms = typed;
    typed.store(0, 5.0f);
    std::printf("%zu %s\\n", uniforms.size(), bbl::ir::typed_join(values).c_str());
    for (const auto& other : {bbl::ir::make_typed<std::uint32_t>(bbl::ir::Value(bbl::js::Array<bbl::ir::Value>{bbl::ir::Value(1.0)})), bbl::ir::Value(1.0)}) {
        try {
            static_cast<void>(bbl::ir::typed_array<float>(other, "setEffectUniforms"));
        } catch (const bbl::js::NamedError& error) {
            std::printf("%s: %s\\n", error.name.c_str(), error.what());
        }
    }
}
`,
        );
        assert.equal(
            output.replaceAll("\r\n", "\n"),
            "2 5,2\nTypeError: setEffectUniforms takes a Float32Array.\nTypeError: setEffectUniforms takes a Float32Array.\n",
        );
    },
);

test(
    "an engine operation's typed-array argument of several element types is the view the value holds",
    { skip: !native },
    () => {
        const output = runGeneratedProgram(
            native!,
            "ir-emit/typed-array-of-bridge",
            `#include <bblite/ir_runtime.hpp>
#include <cstdio>

int main() {
    const bbl::js::Array<bbl::ir::Value> lanes{bbl::ir::Value(1.0), bbl::ir::Value(2.0)};
    for (const auto& value : {bbl::ir::make_typed<float>(bbl::ir::Value(lanes)), bbl::ir::make_typed<double>(bbl::ir::Value(lanes))}) {
        const auto matrices = bbl::ir::typed_array_of<float, double>(value, "setThinInstances");
        std::printf("%zu ", matrices.index());
    }
    try {
        static_cast<void>(bbl::ir::typed_array_of<float, double>(bbl::ir::make_typed<std::uint8_t>(bbl::ir::Value(lanes)), "setThinInstances"));
    } catch (const bbl::js::NamedError& error) {
        std::printf("%s: %s\\n", error.name.c_str(), error.what());
    }
}
`,
        );
        assert.equal(
            output.replaceAll("\r\n", "\n"),
            "0 1 TypeError: setThinInstances takes a Float32Array or a Float64Array.\n",
        );
    },
);

test("refuses a dynamic import emission still reaches, at its site", () => {
    assert.throws(
        () =>
            compileIrSource(
                `async function load(): Promise<unknown> {
    return await import("./helpers.js");
}
load();
`,
                { fileName: "dynamic-import.ts" },
            ),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail === "A dynamic import is not spelled yet." &&
            error.line === 2,
    );
});

test("formats a run-time number with toPrecision as Node does", (t) => {
    const source = `
const values = [0, -0, 1, -1, 2.5, 0.5, 1.45, 123.456, 99.99, 0.000123, 1e-7, 5e-7, 123456789, 1e21, -0.00001, 6.02214076e23, NaN, Infinity, -Infinity];
const lines: string[] = [];
for (const value of values)
    for (const digits of [1, 2, 3, 6, 12, 21])
        lines.push(value.toPrecision(digits));
lines.push((2 / 3).toPrecision());
console.log(lines.join(" "));
`;
    const { cpp } = compileIrSource(source, { fileName: "to-precision.ts" });
    const expected = nodeRun(source);
    assert.equal(expected.uncaught, undefined);
    return t.test(
        "generated C++ prints what Node prints",
        { skip: !native },
        () => {
            runGeneratedProgram(native!, "ir-emit/to-precision", cpp, {
                expectedOutput: expected.stdout,
                flags: OBSERVE_CONSOLE_FLAGS,
            });
        },
    );
});
