import ts from "typescript";
import { encodePinnedErrorContracts } from "./pinned-error.js";
import {
    isExpressionWrapper,
    propertyKey,
    unwrapExpression as unwrapSyntaxWrappers,
    writeSites,
    type WriteSite,
    lastWriter,
    objectLiteralMembers,
    propertyPath,
    sameSource,
    sameSyntax,
    syntaxDigest,
    soleBindingName,
    variableKind,
} from "../compiler/syntax.js";
import {
    sharedUpstreamStore,
    UpstreamSourceStore,
} from "../upstream-source.js";
import {
    moduleScopeVariable,
    pinnedLibraryGlobal,
    pinnedNamesOf,
    registerPinnedSource,
    type PinnedProgram,
    pinnedMember,
} from "../pinned-program.js";
import { mathConstantAccess } from "../compiler/math-intrinsics.js";
import {
    doubleLiteral as cppDoubleLiteral,
    floatLiteral as cppFloatLiteral,
} from "../cpp-literals.js";
import { contractError } from "../source-location.js";
import { pinnedProvenanceLead } from "../pinned-provenance.js";
import { foldNumericBinary, foldNumericUnary } from "./pinned-operators.js";

export interface LoweredSource {
    header: string;
    source: string;
    modulePath: string;
    symbolName: string;
    /** Every pinned symbol the source cites, when it holds more than one. */
    cited?: readonly PinnedSymbol[];
    /** One unit whatever its weight: its frame code inlines its own helpers. */
    whole?: boolean;
}

export interface PinnedSymbol {
    modulePath: string;
    symbolName: string;
}

/** The statement kinds a restated pinned body's inventory names. */
const STATEMENT_KINDS: ReadonlyArray<
    readonly [string, (statement: ts.Statement) => boolean]
> = [
    ["variable statement", ts.isVariableStatement],
    ["if statement", ts.isIfStatement],
    ["for statement", ts.isForStatement],
    ["expression statement", ts.isExpressionStatement],
    ["return statement", ts.isReturnStatement],
];

/**
 * A statement's kind, as an inventory row names it. One projection for
 * every inventory, so the `"other statement"` fallback the refusal prints
 * is stated once: two copies can disagree about a kind the table has no
 * entry for, which is exactly the case an inventory exists to notice.
 */
export function statementKind(statement: ts.Statement): string {
    return (
        STATEMENT_KINDS.find(([, is]) => is(statement))?.[0] ??
        "other statement"
    );
}

// ── The AST reads every lowering shares ──────────────────────────────────────
//
// Each is a pure function of the pinned tree, so a lowerer that holds only a
// `ts.SourceFile` (the glTF leaves, the numeric translator) reads through the
// same code the context's methods do rather than through a copy of it.

export function hasNode(
    root: ts.Node,
    predicate: (node: ts.Node) => boolean,
): boolean {
    let found = false;
    const visit = (node: ts.Node): void => {
        if (found) return;
        if (predicate(node)) {
            found = true;
            return;
        }
        ts.forEachChild(node, visit);
    };
    visit(root);
    return found;
}

export function findNodes<T extends ts.Node>(
    root: ts.Node,
    predicate: (node: ts.Node) => node is T,
): T[] {
    const result: T[] = [];
    const visit = (node: ts.Node): void => {
        if (predicate(node)) result.push(node);
        ts.forEachChild(node, visit);
    };
    visit(root);
    return result;
}

/** The declaration of a statement that declares one variable alone. */
export function soleDeclaration(
    node: ts.Node | undefined,
): ts.VariableDeclaration | undefined {
    return node &&
        ts.isVariableStatement(node) &&
        node.declarationList.declarations.length === 1
        ? node.declarationList.declarations[0]
        : undefined;
}

/** The name a property is declared under, where it is a plain name or literal. */
export function propertyName(name: ts.PropertyName): string | undefined {
    return propertyKey(name);
}

/** The expression under every `as`, `<T>`, `(...)`, `!` and `satisfies` the pin wraps it in. */
export function unwrapExpression(expression: ts.Expression): ts.Expression {
    return unwrapSyntaxWrappers(expression);
}

/**
 * The initializer of a module-scope `const` a pinned module declares.
 *
 * Two things narrow it, and both are the point. Only the file's own top
 * level is consulted, so a same-named local inside some function is a
 * different binding. And the declaration has to be `const`: the module
 * this rule first reached is the demonstration — `hdr-ibl-pipeline.ts`
 * declares `HDR_LOD_GENERATION_SCALE` on one line and a mutable
 * `let _prefilteredEnvironmentExtraUsage = 0` counter on the next, and a
 * scan that folded the second would bake a value the pin means to change.
 *
 * `frozen` admits a module-scope `let` for the one reader that means its
 * initial value: a binding the pin mutates at run time (`MAX_LIGHTS`, which
 * `setMaxLights` grows) that this port freezes and refuses the mutation of.
 */
/** A `const`, or with `frozen` a `let` too: the bindings a pinned module constant reads. */
function admitsModuleConstant(
    variable: ts.Node,
    frozen: boolean | undefined,
): boolean {
    const kind = variableKind(variable);
    return kind === "const" || (frozen === true && kind === "let");
}

function moduleScopeConstant(
    file: ts.SourceFile,
    name: string,
    options: { frozen?: boolean } = {},
): ts.Expression | undefined {
    for (const statement of file.statements) {
        if (
            !ts.isVariableStatement(statement) ||
            !admitsModuleConstant(statement.declarationList, options.frozen)
        ) {
            continue;
        }
        for (const declaration of statement.declarationList.declarations) {
            if (
                ts.isIdentifier(declaration.name) &&
                declaration.name.text === name &&
                declaration.initializer
            ) {
                return declaration.initializer;
            }
        }
    }
    return undefined;
}

/**
 * The initializer of the first variable a pinned scope declares under a
 * name, at any depth, searching several roots in order when the scope is
 * split (a body and the arm it guards). A whole module is a scope too; its
 * module-scope constants read through `LoweringContext.pinnedConstant`,
 * which stops at the top level and follows imports.
 */
export function variableInitializer(
    scope: ts.Node | readonly ts.Node[],
    variableName: string,
): ts.Expression {
    const roots: readonly ts.Node[] = isNodeList(scope) ? scope : [scope];
    let initializer: ts.Expression | undefined;
    const visit = (node: ts.Node): void => {
        if (initializer) return;
        if (
            ts.isVariableDeclaration(node) &&
            ts.isIdentifier(node.name) &&
            node.name.text === variableName &&
            node.initializer
        ) {
            initializer = node.initializer;
            return;
        }
        ts.forEachChild(node, visit);
    };
    roots.forEach(visit);
    if (!initializer) {
        contractError(
            roots[0]!,
            `Expected variable '${variableName}' with an initializer.`,
        );
    }
    return initializer;
}

function isNodeList(
    scope: ts.Node | readonly ts.Node[],
): scope is readonly ts.Node[] {
    return Array.isArray(scope);
}

/**
 * The top-level function a pinned module declares with a body, or undefined.
 *
 * The one lookup behind `LoweringContext.functionDeclaration` and the glTF
 * leaves' `topLevelFunction`, which hold only a `ts.SourceFile` and refuse
 * in their own voice.
 */
export function topLevelFunctionDeclaration(
    file: ts.SourceFile,
    name: string,
): (ts.FunctionDeclaration & { body: ts.Block }) | undefined {
    return file.statements.find(
        (statement): statement is ts.FunctionDeclaration & { body: ts.Block } =>
            ts.isFunctionDeclaration(statement) &&
            statement.name?.text === name &&
            statement.body !== undefined,
    );
}

/**
 * A pinned declaration's own source text from its first token after any
 * `export` modifier: the form a generation-time executor wraps in a
 * function body, where a module-level `export` does not parse.
 */
export function unexportedDeclarationText(
    declaration: ts.FunctionDeclaration,
): string {
    const file = declaration.getSourceFile();
    // The first token that is not `export`: a remaining modifier (`async`)
    // or the `function` keyword itself.
    const first = declaration
        .getChildren(file)
        .flatMap((child) =>
            child.kind === ts.SyntaxKind.SyntaxList
                ? child.getChildren(file)
                : [child],
        )
        .find(
            (token) =>
                token.kind !== ts.SyntaxKind.ExportKeyword &&
                !ts.isJSDoc(token),
        );
    return file.text.slice(
        (first ?? declaration).getStart(file),
        declaration.end,
    );
}

/**
 * The two sides of a pinned `<left> ?? <right>` default.
 *
 * Every lowerer that anchors a pinned default splits this expression, so
 * the split is stated once. A caller anchoring a pinned `||` default (the
 * falsy-name fallbacks) passes `BarBarToken` as the operator.
 */
export function nullishDefault(
    expression: ts.Expression,
    operator: ts.SyntaxKind = ts.SyntaxKind.QuestionQuestionToken,
): { left: ts.Expression; right: ts.Expression } | undefined {
    const node = unwrapExpression(expression);
    if (!ts.isBinaryExpression(node) || node.operatorToken.kind !== operator) {
        return undefined;
    }
    return { left: node.left, right: node.right };
}

/** A pinned constant's initializer, with the module declaring it. */
interface PinnedConstant {
    initializer: ts.Expression;
    file: ts.SourceFile;
}

/** How `numericValue` reaches past the expression it is handed. */
interface NumericValueOptions {
    /**
     * The constant an identifier names. The default reads a module-scope
     * `const` its own file declares; a caller with a store follows imports
     * too.
     */
    constant?: (identifier: ts.Identifier) => PinnedConstant | undefined;
    /** The refusal, in the caller's own voice. */
    refuse?: (node: ts.Node, file: ts.SourceFile) => never;
}

/**
 * The declaration an identifier in pinned source names, resolved by the
 * checker of the program that parsed its file rather than by its spelling:
 * a local that shadows a module constant is the local, and an import is
 * followed through its rename and re-exports.
 */
function declarationOf(identifier: ts.Identifier): ts.Declaration | undefined {
    const file = ts.getOriginalNode(identifier).getSourceFile() as
        ts.SourceFile | undefined;
    if (!file) {
        throw new Error(
            `The synthesized name '${identifier.text}' has no declaration; ` +
                "a constant named by a string reads through pinnedNumber.",
        );
    }
    return pinnedNamesOf(file).declarationOf(identifier);
}

/**
 * The module-scope constant a pinned identifier names: a `const` (or, with
 * `frozen`, a `let`) declared at a module's top level with an initializer.
 * `sameFile` keeps the reader to the identifier's own module.
 */
export function constantOf(
    identifier: ts.Identifier,
    options: { frozen?: boolean; sameFile?: boolean } = {},
): PinnedConstant | undefined {
    const declaration = moduleScopeVariable(declarationOf(identifier));
    if (!declaration?.initializer) return undefined;
    if (!admitsModuleConstant(declaration, options.frozen)) return undefined;
    const file = declaration.getSourceFile();
    if (
        options.sameFile &&
        file !== ts.getOriginalNode(identifier).getSourceFile()
    ) {
        return undefined;
    }
    return { initializer: declaration.initializer, file };
}

function sameFileConstant(
    identifier: ts.Identifier,
): PinnedConstant | undefined {
    return constantOf(identifier, { sameFile: true });
}

/**
 * The number a pinned expression states as a constant.
 *
 * The pin writes a constant as the LAYOUT it describes whenever the layout
 * is the point -- the splat UBO is `16 * 4 * 3 + 8 * 4`, and its SH sibling
 * is the same plus one more `4 * 4`; a spot default is `Math.PI / 4` -- so
 * a caller that reads the number cannot read a literal. Folding the
 * arithmetic keeps the value the pin's; refusing it would have to be
 * answered by restating the product at the caller, which is the copy that
 * drifts. A name resolves through `options.constant`.
 */
export function numericValue(
    expression: ts.Expression,
    file: ts.SourceFile,
    options: NumericValueOptions = {},
): number {
    const unwrapped = unwrapExpression(expression);
    if (ts.isNumericLiteral(unwrapped)) return Number(unwrapped.text);
    if (ts.isPrefixUnaryExpression(unwrapped)) {
        const folded = foldNumericUnary(
            unwrapped.operator,
            numericValue(unwrapped.operand, file, options),
        );
        if (folded !== undefined) return folded;
    }
    const mathConstant = mathConstantAccess(
        unwrapped,
        pinnedLibraryGlobal,
        pinnedMember,
    );
    if (mathConstant) return mathConstant.value;
    if (ts.isBinaryExpression(unwrapped)) {
        const folded = foldNumericBinary(
            unwrapped.operatorToken.kind,
            numericValue(unwrapped.left, file, options),
            numericValue(unwrapped.right, file, options),
        );
        if (folded !== undefined) return folded;
    }
    if (ts.isIdentifier(unwrapped)) {
        const bound = (options.constant ?? sameFileConstant)(unwrapped);
        if (bound) return numericValue(bound.initializer, bound.file, options);
    }
    if (options.refuse) return options.refuse(unwrapped, file);
    return contractError(
        unwrapped,
        `Expected numeric constant, found ${unwrapped.getText(file)}.`,
    );
}

export class LoweringContext {
    public constructor(
        public readonly store: UpstreamSourceStore = sharedUpstreamStore(),
    ) {}

    /** The typed program over the store's sources: symbols and types of pinned nodes. */
    public get program(): PinnedProgram {
        return this.store.program;
    }

    /** `declarationOf`: what a pinned identifier names, by the checker. */
    public declarationOf(
        identifier: ts.Identifier,
    ): ts.Declaration | undefined {
        return declarationOf(identifier);
    }

    /** `constantOf`: the module-scope constant a pinned identifier names, wherever declared. */
    public constantOf(
        identifier: ts.Identifier,
        options: { frozen?: boolean } = {},
    ): PinnedConstant | undefined {
        return constantOf(identifier, options);
    }

    /** The initializer of the variable a pinned identifier names, wherever declared. */
    public initializerOf(identifier: ts.Identifier): ts.Expression {
        const declaration = declarationOf(identifier);
        if (
            !declaration ||
            !ts.isVariableDeclaration(declaration) ||
            !declaration.initializer
        ) {
            return contractError(
                identifier,
                `Expected '${identifier.text}' to name a variable with an initializer.`,
            );
        }
        return declaration.initializer;
    }

    /** The function with a body a pinned identifier names, wherever declared. */
    public functionOf(identifier: ts.Identifier): {
        file: ts.SourceFile;
        declaration: ts.FunctionDeclaration & { body: ts.Block };
    } {
        const declaration = declarationOf(identifier);
        if (
            !declaration ||
            !ts.isFunctionDeclaration(declaration) ||
            !declaration.body
        ) {
            return contractError(
                identifier,
                `Expected '${identifier.text}' to name a function with a body.`,
            );
        }
        return {
            file: declaration.getSourceFile(),
            declaration: declaration as ts.FunctionDeclaration & {
                body: ts.Block;
            },
        };
    }

    private readonly citations = new Set<Map<string, PinnedSymbol>>();

    /** `lower`'s result, with the pinned symbols its provenance comments cite. */
    public citing<Result>(lower: () => Result): {
        result: Result;
        cited: PinnedSymbol[];
    } {
        const cited = new Map<string, PinnedSymbol>();
        this.citations.add(cited);
        try {
            return { result: lower(), cited: [...cited.values()] };
        } finally {
            this.citations.delete(cited);
        }
    }

    public provenance(
        modulePath: string,
        symbolName: string,
        extra?: string,
    ): string {
        for (const cited of this.citations)
            cited.set(`${modulePath}#${symbolName}`, {
                modulePath,
                symbolName,
            });
        const base =
            `${pinnedProvenanceLead}${this.store.pin.package}@${this.store.pin.version} ` +
            `(${this.store.pin.sourceVersion}) ${modulePath}#${symbolName}`;
        return `${base}${extra ? ` and ${extra}` : ""}.`;
    }

    /**
     * A pinned module as this context's store serves it, owned by that
     * store's typed program: a store that serves an edited module resolves
     * that module's names through its own program.
     */
    public sourceFile(modulePath: string): ts.SourceFile {
        const file = this.store.getSourceFile(modulePath);
        registerPinnedSource(file, () => this.store.program);
        return file;
    }

    public contractError(node: ts.Node, message: string): never {
        return contractError(node, message);
    }

    public hasNode(
        root: ts.Node,
        predicate: (node: ts.Node) => boolean,
    ): boolean {
        return hasNode(root, predicate);
    }

    public countNodes(
        root: ts.Node,
        predicate: (node: ts.Node) => boolean,
    ): number {
        return findNodes(root, (node): node is ts.Node => predicate(node))
            .length;
    }

    public findNodes<T extends ts.Node>(
        root: ts.Node,
        predicate: (node: ts.Node) => node is T,
    ): T[] {
        return findNodes(root, predicate);
    }

    /** Every `<target>[...] = ...` store inside a pinned writer, in order. */
    public pinnedElementStores(
        declaration: ts.Node,
        target: string,
    ): Array<{ left: ts.ElementAccessExpression; right: ts.Expression }> {
        return this.findNodes(
            declaration,
            (node): node is ts.BinaryExpression =>
                ts.isBinaryExpression(node) &&
                node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                ts.isElementAccessExpression(node.left) &&
                ts.isIdentifier(node.left.expression) &&
                node.left.expression.text === target,
        ).map((store) => {
            if (!ts.isElementAccessExpression(store.left)) {
                this.contractError(store, "Expected an element store.");
            }
            return { left: store.left, right: store.right };
        });
    }

    public propertyName(name: ts.PropertyName): string | undefined {
        return propertyName(name);
    }

    public hasNamedImport(modulePath: string, importedName: string): boolean {
        return this.namedImport(modulePath, importedName) !== undefined;
    }
    /**
     * The declaration that brings a named import into a module.
     *
     * Shared because two questions are asked of it: whether a module imports
     * a symbol at all, and which module it comes from.
     */
    private namedImport(
        modulePath: string,
        importedName: string,
    ): ts.ImportDeclaration | undefined {
        return this.sourceFile(modulePath).statements.find(
            (statement): statement is ts.ImportDeclaration =>
                ts.isImportDeclaration(statement) &&
                statement.importClause?.namedBindings !== undefined &&
                ts.isNamedImports(statement.importClause.namedBindings) &&
                statement.importClause.namedBindings.elements.some(
                    (element) =>
                        (element.propertyName?.text ?? element.name.text) ===
                        importedName,
                ),
        );
    }

    /**
     * The module a named import comes from, as a store path.
     *
     * The pin splits a composer across modules — the sprite custom shader's
     * prologue lives in the pipeline module and its extra-texture bindings in
     * the shared custom-shader core — so following the import is what lets a
     * builder be read where the pin actually declares it rather than only
     * where it is called.
     */
    public moduleOfImport(
        modulePath: string,
        importedName: string,
    ): string | undefined {
        const declaration = this.namedImport(modulePath, importedName);
        if (!declaration || !ts.isStringLiteral(declaration.moduleSpecifier)) {
            return undefined;
        }
        return this.store.resolveImport(
            modulePath,
            declaration.moduleSpecifier.text,
        );
    }

    /**
     * The module declaring a name a module uses: the module itself when it
     * declares the name at top level, else the one it imports the name from.
     * 1.37.0 moved the cubemap skyboxes' `createSkyboxBuffers` into a module
     * both import, so a builder is read where it is declared.
     */
    public declaringModule(
        modulePath: string,
        name: string,
    ): string | undefined {
        const declaredHere = this.sourceFile(modulePath).statements.some(
            (statement) =>
                ts.isVariableStatement(statement)
                    ? statement.declarationList.declarations.some(
                          (variable) =>
                              ts.isIdentifier(variable.name) &&
                              variable.name.text === name,
                      )
                    : (ts.isFunctionDeclaration(statement) ||
                          ts.isClassDeclaration(statement) ||
                          ts.isInterfaceDeclaration(statement) ||
                          ts.isTypeAliasDeclaration(statement) ||
                          ts.isEnumDeclaration(statement)) &&
                      statement.name?.text === name,
        );
        return declaredHere
            ? modulePath
            : this.moduleOfImport(modulePath, name);
    }
    /**
     * The mesh name a pinned factory finishes under.
     *
     * `createSphere(engine, options)` returns
     * `createMeshFromData(engine, "sphere", ...)`, and that literal is what
     * scene code finds the mesh by — so every emitter reads it from the
     * factory rather than restating it.
     */
    public pinnedFactoryMeshName(symbolName: string): string {
        const { declaration } = this.functionDeclaration(
            "src/mesh/mesh-factories.ts",
            symbolName,
        );
        const call = this.callExpression(declaration, "createMeshFromData");
        const name = call.arguments[1]
            ? this.unwrapExpression(call.arguments[1])
            : undefined;
        return name && ts.isStringLiteral(name)
            ? name.text
            : this.contractError(
                  declaration,
                  `Expected ${symbolName} to pass its literal mesh name ` +
                      "to createMeshFromData.",
              );
    }

    public functionDeclaration(
        modulePath: string,
        symbolName: string,
    ): {
        file: ts.SourceFile;
        declaration: ts.FunctionDeclaration;
    } {
        const file = this.sourceFile(modulePath);
        const declaration = topLevelFunctionDeclaration(file, symbolName);
        if (!declaration) {
            this.contractError(
                file,
                `Expected function '${symbolName}' with a body.`,
            );
        }
        return { file, declaration };
    }

    /**
     * A pinned signature's parameter list, by name and in order, or
     * generation refuses under `label`. A name carries the pin's markers:
     * `...rest`, `optional?` and `defaulted=`.
     */
    public assertParameterNames(
        declaration: ts.SignatureDeclaration,
        names: readonly string[],
        label: string,
    ): void {
        const actual = declaration.parameters.map(
            (parameter) =>
                `${parameter.dotDotDotToken ? "..." : ""}${soleBindingName(parameter.name)}${parameter.questionToken ? "?" : ""}${parameter.initializer ? "=" : ""}`,
        );
        if (actual.join() !== names.join())
            this.contractError(
                declaration,
                `${label}: expected (${names.join(", ")}), found (${actual.join(", ")}).`,
            );
    }

    /**
     * A native seam's contract over a pinned function: its statements keep
     * the shapes of `source`, or generation refuses under `label`.
     */
    public assertFunctionContract(
        modulePath: string,
        symbolName: string,
        source: string,
        label: string,
    ): void {
        const { file, declaration } = this.functionDeclaration(
            modulePath,
            symbolName,
        );
        this.assertStatementShapes(file, [declaration], source, label);
    }

    /**
     * A native seam's contract over pinned syntax it transcribes without
     * restating it: `nodes` keep the digest recorded when the seam was read
     * (`pinned-contract-digests.ts`), or generation refuses at `owner`,
     * naming the digest to record once the seam is re-read.
     */
    public assertPinnedDigest(
        owner: ts.Node,
        nodes: readonly ts.Node[],
        expected: string,
        label: string,
    ): void {
        const actual = syntaxDigest(nodes);
        if (actual !== expected)
            this.contractError(
                owner,
                `${label} statements changed; the native seam must be re-read against the pin (its digest is now ${actual}).`,
            );
    }

    /** {@link assertPinnedDigest} over whole functions, by `module#symbol`. */
    public assertPinnedFunctionDigests(
        digests: Readonly<Record<string, string>>,
        label: string,
    ): void {
        for (const [key, expected] of Object.entries(digests)) {
            const [modulePath, symbolName] = key.split("#");
            const { declaration } = this.functionDeclaration(
                modulePath!,
                symbolName!,
            );
            this.assertPinnedDigest(
                declaration,
                [declaration],
                expected,
                `${key} ${label}`,
            );
        }
    }

    /** The top-level class a pinned module declares under a name. */
    public classDeclaration(
        modulePath: string,
        name: string,
    ): { file: ts.SourceFile; declaration: ts.ClassDeclaration } {
        const file = this.sourceFile(modulePath);
        const declaration = file.statements.find(
            (statement): statement is ts.ClassDeclaration =>
                ts.isClassDeclaration(statement) &&
                statement.name?.text === name,
        );
        if (!declaration) {
            this.contractError(file, `Expected class '${name}'.`);
        }
        return { file, declaration };
    }

    /** The top-level enum a pinned module declares under a name. */
    public enumDeclaration(
        modulePath: string,
        name: string,
    ): { file: ts.SourceFile; declaration: ts.EnumDeclaration } {
        const file = this.sourceFile(modulePath);
        const declaration = file.statements.find(
            (statement): statement is ts.EnumDeclaration =>
                ts.isEnumDeclaration(statement) && statement.name.text === name,
        );
        if (!declaration) {
            this.contractError(file, `Expected enum '${name}'.`);
        }
        return { file, declaration };
    }

    /**
     * The number one member of a pinned enum stands for, read from its own
     * initializer. A member the pin leaves to implicit numbering refuses:
     * its value is its position, which is a contract a reader has to state
     * rather than infer.
     */
    public enumMember(
        modulePath: string,
        enumName: string,
        memberName: string,
    ): number {
        const { file, declaration } = this.enumDeclaration(
            modulePath,
            enumName,
        );
        const member = declaration.members.find(
            (candidate) => this.propertyName(candidate.name) === memberName,
        );
        if (!member?.initializer) {
            this.contractError(
                member ?? declaration,
                `Expected ${enumName}.${memberName} with an explicit value.`,
            );
        }
        return this.numericValue(member.initializer, file);
    }

    /**
     * A function-like the pin declares as a member of a module-level object,
     * by `object.member`.
     *
     * Several pinned extensions expose their contract that way — the
     * uv-transform extension's `writeUbo` is a method on the exported
     * `pbrExt` literal rather than a top-level declaration — so a lowerer
     * that walks pinned bodies has to reach both shapes. The body may be a
     * block or a single expression: a Standard extension states `_detect`
     * both ways, and a caller that needs a block says so itself.
     */
    public methodDeclaration(
        modulePath: string,
        path: string,
    ): {
        file: ts.SourceFile;
        declaration: ts.FunctionLikeDeclarationBase;
    } {
        const file = this.sourceFile(modulePath);
        const [objectName, memberName] = path.split(".");
        if (!objectName || !memberName) {
            this.contractError(
                file,
                `Expected an object member path such as 'pbrExt.writeUbo', ` +
                    `got '${path}'.`,
            );
        }
        let found: ts.FunctionLikeDeclarationBase | undefined;
        const visit = (node: ts.Node): void => {
            if (
                found === undefined &&
                ts.isVariableDeclaration(node) &&
                ts.isIdentifier(node.name) &&
                node.name.text === objectName &&
                node.initializer &&
                ts.isObjectLiteralExpression(node.initializer)
            ) {
                for (const property of node.initializer.properties) {
                    const named = property.name;
                    if (!named || !ts.isIdentifier(named)) continue;
                    if (named.text !== memberName) continue;
                    // `writeUbo(...) {}`, `writeUbo: (...) => {}` and
                    // `_detect: (mat) => (mat._x ? FLAG : 0)` all qualify.
                    const initializer = ts.isPropertyAssignment(property)
                        ? this.unwrapExpression(property.initializer)
                        : undefined;
                    const candidate = ts.isMethodDeclaration(property)
                        ? property
                        : initializer &&
                            (ts.isFunctionExpression(initializer) ||
                                ts.isArrowFunction(initializer))
                          ? initializer
                          : undefined;
                    if (candidate?.body) {
                        found = candidate;
                    }
                }
            }
            ts.forEachChild(node, visit);
        };
        visit(file);
        if (!found) {
            this.contractError(
                file,
                `Expected '${path}' to be a function with a body.`,
            );
        }
        return { file, declaration: found };
    }

    /**
     * A function-like the pin assigns to a property inside a named function:
     * a member of an object literal built there, or a property assignment.
     *
     * The light factories are shaped that way: `createPointLight` hands a
     * factory an object carrying `_writeLightUbo: (data, offset) => { ... }`, so
     * the writer is neither top-level nor a member of a module-level literal.
     * `enableBentNormals` installs `ext.writeUbo = (data, mat, offsets) => { ... }`
     * on an existing extension. Searches the whole declaration, because which
     * object holds it is the pin's business rather than a contract worth
     * pinning.
     */
    public propertyFunction(
        modulePath: string,
        functionName: string,
        propertyName: string,
        // A caller lowering the ONE writer a factory builds asks for
        // uniqueness: a second literal carrying the same name would
        // otherwise be lowered or skipped by declaration order alone.
        options: { unique?: boolean } = {},
    ): {
        file: ts.SourceFile;
        declaration: ts.FunctionLikeDeclarationBase & { body: ts.Block };
    } {
        const { file, declaration } = this.functionDeclaration(
            modulePath,
            functionName,
        );
        const found: (ts.FunctionLikeDeclarationBase & { body: ts.Block })[] =
            [];
        const visit = (node: ts.Node): void => {
            if (found.length > 0 && !options.unique) return;
            const assigned =
                ts.isBinaryExpression(node) &&
                node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                ts.isPropertyAccessExpression(node.left) &&
                node.left.name.text === propertyName
                    ? this.unwrapExpression(node.right)
                    : undefined;
            if (
                assigned ||
                ((ts.isPropertyAssignment(node) ||
                    ts.isMethodDeclaration(node)) &&
                    node.name &&
                    ts.isIdentifier(node.name) &&
                    node.name.text === propertyName)
            ) {
                const initializer =
                    assigned ??
                    (ts.isPropertyAssignment(node)
                        ? node.initializer
                        : undefined);
                const candidate = ts.isMethodDeclaration(node)
                    ? node
                    : initializer &&
                        (ts.isFunctionExpression(initializer) ||
                            ts.isArrowFunction(initializer))
                      ? initializer
                      : undefined;
                if (candidate?.body && ts.isBlock(candidate.body)) {
                    found.push(
                        candidate as ts.FunctionLikeDeclarationBase & {
                            body: ts.Block;
                        },
                    );
                    return;
                }
            }
            ts.forEachChild(node, visit);
        };
        visit(declaration);
        if (found.length === 0 || (options.unique && found.length > 1)) {
            this.contractError(
                declaration,
                `Expected '${functionName}' to build an object carrying ` +
                    `${options.unique ? "exactly one " : ""}'${propertyName}' ` +
                    "as a function with a body.",
            );
        }
        return { file, declaration: found[0]! };
    }

    /**
     * The method an object literal's last writer of `name` is
     * ({@link lastWriter}; a spread is the caller's contract), with a body.
     */
    public objectMethod(
        object: ts.ObjectLiteralExpression,
        name: string,
    ): ts.MethodDeclaration & { body: ts.Block } {
        const writer = lastWriter(
            objectLiteralMembers(object),
            name,
            () => false,
        );
        const method =
            writer !== "unknown" &&
            writer?.kind === "method" &&
            ts.isMethodDeclaration(writer.node)
                ? writer.node
                : undefined;
        if (!method?.body)
            return this.contractError(
                object,
                `Expected a '${name}' method with a body.`,
            );
        return method as ts.MethodDeclaration & { body: ts.Block };
    }

    public objectInitializer(
        declaration: ts.Node,
        variableName: string,
    ): ts.ObjectLiteralExpression {
        let object: ts.ObjectLiteralExpression | undefined;
        const visit = (node: ts.Node): void => {
            if (
                ts.isVariableDeclaration(node) &&
                ts.isIdentifier(node.name) &&
                node.name.text === variableName &&
                node.initializer
            ) {
                const initializer = this.unwrapExpression(node.initializer);
                if (ts.isObjectLiteralExpression(initializer)) {
                    object = initializer;
                }
            }
            ts.forEachChild(node, visit);
        };
        visit(declaration);
        if (!object) {
            this.contractError(
                declaration,
                `Expected variable '${variableName}' with an object-literal initializer.`,
            );
        }
        return object;
    }

    /**
     * Every write anywhere in the pinned sources ({@link writeSites}) whose
     * target is the binding or property `name`, whatever the receiver.
     */
    public writersOf(name: string): readonly WriteSite[] {
        return this.pinnedAccesses().writes.get(name) ?? [];
    }

    /** One pinned walk owns the write and property-access indexes. */
    private pinnedAccesses(): PinnedAccesses {
        let index = accessIndexes.get(this);
        if (!index) {
            const writes = new Map<string, WriteSite[]>();
            const members = new Map<string, ts.PropertyAccessExpression[]>();
            for (const modulePath of this.store.listSources()) {
                if (!modulePath.startsWith("src/")) continue;
                const visit = (node: ts.Node): void => {
                    if (ts.isPropertyAccessExpression(node)) {
                        const accesses = members.get(node.name.text) ?? [];
                        accesses.push(node);
                        members.set(node.name.text, accesses);
                    }
                    for (const write of writeSites(node)) {
                        const target = write.target;
                        const written = ts.isIdentifier(target)
                            ? target.text
                            : ts.isPropertyAccessExpression(target)
                              ? target.name.text
                              : undefined;
                        if (written === undefined) continue;
                        const sites = writes.get(written) ?? [];
                        sites.push(write);
                        writes.set(written, sites);
                    }
                    ts.forEachChild(node, visit);
                };
                visit(this.sourceFile(modulePath));
            }
            index = { writes, members };
            accessIndexes.set(this, index);
        }
        return index;
    }

    /**
     * Assert that the hook `name` (a module binding or an opt-in property) is
     * written, anywhere in the pin, only inside `installer` of `module`: a
     * lowering may then bind it absent where no reached program calls the
     * installer.
     */
    public assertWrittenOnlyBy(
        name: string,
        module: string,
        installer: string,
    ): void {
        const owner = this.functionDeclaration(module, installer).declaration;
        const writes = this.writersOf(name).map((write) => write.node);
        if (!writes.length || !writes.every((write) => within(write, owner)))
            this.contractError(
                owner,
                `Expected '${name}' written only by '${installer}'.`,
            );
    }

    /**
     * Assert that the member `name` is read and written, anywhere in the
     * pin, only inside the listed functions: state they alone keep, which a
     * lowering may leave unrepresented while none of them that reads it
     * has a compiler route.
     */
    public assertAccessedOnlyIn(
        name: string,
        owners: readonly (readonly [module: string, symbol: string])[],
    ): void {
        const declarations = owners.map(
            ([module, symbol]) =>
                this.functionDeclaration(module, symbol).declaration,
        );
        const accesses = this.pinnedAccesses().members.get(name) ?? [];
        const stray = accesses.find(
            (access) =>
                !declarations.some((declaration) =>
                    within(access, declaration),
                ),
        );
        if (!accesses.length || stray)
            this.contractError(
                stray ?? declarations[0]!,
                `Expected '${name}' accessed only in ${owners.map(([, symbol]) => symbol).join(", ")}.`,
            );
    }

    /**
     * A pinned object literal of named numeric constants, by key: an enum the
     * pin spells as a table, or a lookup over a null prototype (whose
     * `__proto__: null` entry is the prototype, not a key).
     */
    public numericObject(
        declaration: ts.Node,
        variableName: string,
    ): Map<string, number> {
        const literal = this.objectInitializer(declaration, variableName);
        const file = literal.getSourceFile();
        const members = new Map<string, number>();
        for (const member of literal.properties) {
            const name = ts.isPropertyAssignment(member)
                ? propertyKey(member.name)
                : undefined;
            if (name === undefined || !ts.isPropertyAssignment(member))
                return this.contractError(
                    member,
                    `Expected ${variableName} members to be named numeric properties.`,
                );
            if (name === "__proto__") {
                this.assertExpressionShape(
                    member.initializer,
                    "null",
                    `${variableName} null prototype`,
                );
                continue;
            }
            members.set(name, this.numericValue(member.initializer, file));
        }
        return members;
    }

    /**
     * The module and export a registry arm resolves to: `return (await
     * import("./x.js")).name`, or the same awaited access wrapped in an
     * arrow the registry calls on demand. Two pinned registries (node
     * particle blocks, flow-graph block definitions) are switches over
     * such arms; the walk is stated once.
     */
    public resolveImport(
        fromModule: string,
        specifier: ts.StringLiteral,
    ): string {
        const module = this.store.resolveImport(fromModule, specifier.text);
        if (!module) {
            this.contractError(
                specifier,
                "The registry imports a module the pin does not ship.",
            );
        }
        return module;
    }

    public dynamicImportExport(
        registryModule: string,
        returned: ts.ReturnStatement | ts.Expression,
    ): { module: string; exportName: string } {
        const expression = ts.isReturnStatement(returned)
            ? returned.expression
            : returned;
        let access = expression ? this.unwrapExpression(expression) : undefined;
        if (access && ts.isArrowFunction(access) && !ts.isBlock(access.body)) {
            access = this.unwrapExpression(access.body);
        }
        const awaited =
            access && ts.isPropertyAccessExpression(access)
                ? this.unwrapExpression(access.expression)
                : undefined;
        const imported =
            awaited && ts.isAwaitExpression(awaited)
                ? this.unwrapExpression(awaited.expression)
                : undefined;
        const specifier = imported && this.dynamicImportSpecifier(imported);
        if (!access || !ts.isPropertyAccessExpression(access) || !specifier) {
            this.contractError(
                returned,
                "The registry arm is not a dynamic import.",
            );
        }
        return {
            module: this.resolveImport(registryModule, specifier),
            exportName: access.name.text,
        };
    }

    /** The string literal specifier of `import("./...")`, or undefined. */
    public dynamicImportSpecifier(
        node: ts.Expression,
    ): ts.StringLiteral | undefined {
        const expression = this.unwrapExpression(node);
        if (
            !ts.isCallExpression(expression) ||
            expression.expression.kind !== ts.SyntaxKind.ImportKeyword ||
            expression.arguments.length !== 1
        ) {
            return undefined;
        }
        const argument = expression.arguments[0];
        return argument && ts.isStringLiteral(argument) ? argument : undefined;
    }

    public variableInitializer(
        scope: ts.Node | readonly ts.Node[],
        variableName: string,
    ): ts.Expression {
        return variableInitializer(scope, variableName);
    }

    /**
     * The one declaration of `name` a scope holds, with its initializer and
     * the statement declaring it: anywhere under a node, or among a statement
     * list's own statements (a body's top level). None, or a second one, is
     * a contract failure.
     */
    public declaredVariable(
        scope: ts.Node | readonly ts.Statement[],
        name: string,
    ): {
        initializer: ts.Expression;
        statement: ts.VariableStatement | undefined;
    } {
        const named = (node: ts.Node): node is ts.VariableDeclaration =>
            ts.isVariableDeclaration(node) &&
            ts.isIdentifier(node.name) &&
            node.name.text === name;
        const found = isNodeList(scope)
            ? scope.flatMap((statement) =>
                  ts.isVariableStatement(statement)
                      ? statement.declarationList.declarations.filter(named)
                      : [],
              )
            : findNodes(scope, named);
        const declaration = found[0];
        if (found.length !== 1 || !declaration?.initializer) {
            return this.contractError(
                isNodeList(scope) ? scope[0]! : scope,
                `Expected one '${name}' declaration with an initializer.`,
            );
        }
        const list = declaration.parent;
        return {
            initializer: declaration.initializer,
            statement:
                ts.isVariableDeclarationList(list) &&
                ts.isVariableStatement(list.parent)
                    ? list.parent
                    : undefined,
        };
    }

    /** The expression a pinned function's `index`th return statement returns. */
    public returnedExpression(
        modulePath: string,
        symbol: string,
        index = 0,
    ): ts.Expression {
        const owner = this.functionDeclaration(modulePath, symbol).declaration;
        const returned = this.findNodes(
            owner,
            (node): node is ts.ReturnStatement => ts.isReturnStatement(node),
        )[index]?.expression;
        if (!returned) {
            this.contractError(
                owner,
                `Pinned ${symbol} no longer returns ${index + 1} expression(s).`,
            );
        }
        return returned;
    }

    public returnObject(
        declaration: ts.FunctionDeclaration,
    ): ts.ObjectLiteralExpression {
        let object: ts.ObjectLiteralExpression | undefined;
        const visit = (node: ts.Node): void => {
            if (!object && ts.isReturnStatement(node) && node.expression) {
                const expression = this.unwrapExpression(node.expression);
                if (ts.isObjectLiteralExpression(expression)) {
                    object = expression;
                    return;
                }
            }
            ts.forEachChild(node, visit);
        };
        visit(declaration);
        if (!object) {
            this.contractError(
                declaration,
                "Expected an object-literal return value.",
            );
        }
        return object;
    }

    public propertyPath(expression: ts.Expression): string[] | undefined {
        return propertyPath(expression);
    }

    /**
     * Whether an expression has the given shape, without failing when it
     * does not. `assertExpressionShape` answers "this expression is still
     * the pin's"; this answers "which of these expressions is the one I
     * mean", which is what a lowerer needs when the pinned body states a
     * contract several times over different operands and only the count
     * of matches is the contract.
     */
    public expressionMatchesShape(
        actual: ts.Expression,
        expectedSource: string,
    ): boolean {
        return sameSource(actual, expectedSource, "expression");
    }

    /** Select a canonical expression case by AST, retaining its native projection key. */
    public matchingExpressionShape<T extends string>(
        actual: ts.Expression | undefined,
        choices: readonly T[],
    ): T | undefined {
        return actual === undefined
            ? undefined
            : choices.find((choice) =>
                  this.expressionMatchesShape(actual, choice),
              );
    }

    /**
     * A restated pinned body's statement inventory: the kind of every
     * statement, in the pin's order. Shape contracts assert a shape is
     * PRESENT and order contracts skip whatever sits between two ordered
     * calls, so neither notices a statement the pin adds; the inventory
     * does. `project` names a statement's kind, or undefined to skip a
     * statement the inventory does not describe.
     */
    public assertStatementInventory(
        owner: ts.Node,
        statements: readonly ts.Statement[],
        symbolName: string,
        restated: string,
        expected: readonly string[],
        project: (
            statement: ts.Statement,
        ) => string | undefined = statementKind,
    ): void {
        const found = statements
            .map(project)
            .filter((entry): entry is string => entry !== undefined);
        if (
            found.length === expected.length &&
            found.every((entry, index) => entry === expected[index])
        ) {
            return;
        }
        this.contractError(
            owner,
            `${symbolName} carries [${found.join("; ")}]; ${restated} of ` +
                `exactly [${expected.join("; ")}], so an added or reordered ` +
                "arm must be read and re-emitted rather than silently " +
                "dropped.",
        );
    }

    /** Complete AST checks for a restated statement slice, including nested bodies. */
    public assertStatementShapes(
        owner: ts.Node,
        statements: readonly ts.Statement[],
        expectedSource: string,
        label: string,
    ): void {
        if (
            expectedSource.includes("new Error") &&
            statements.some((statement) =>
                this.hasCall(statement, "ThrowLiteError"),
            )
        )
            expectedSource = encodePinnedErrorContracts(
                this,
                expectedSource,
                owner,
            );
        const expected = ts.createSourceFile(
            "expected-statements.ts",
            expectedSource,
            ts.ScriptTarget.Latest,
            true,
            ts.ScriptKind.TS,
        ).statements;
        this.assertStatementInventory(
            owner,
            statements,
            label,
            "the native seam preserves the statements",
            expected.map(statementKind),
        );
        for (const [index, statement] of statements.entries()) {
            if (!sameSyntax(statement, expected[index]!)) {
                this.contractError(
                    statement,
                    `${label} statement ${index + 1} changed; the native seam must be re-read.`,
                );
            }
        }
    }

    /**
     * The count form of the contract above: the pinned body states the
     * shape `count` times, no more and no fewer. One home so every
     * lowerer counts the same way.
     */
    public expectShapeCount(
        root: ts.Node,
        expected: string,
        label: string,
        count = 1,
    ): void {
        // A wrapper fingerprints as its operand, and the walk visits both;
        // the operand is the shape, the wrapper is not a second statement
        // of it.
        const found = this.findNodes(
            root,
            (node): node is ts.Expression =>
                !isExpressionWrapper(node) &&
                this.expressionMatchesShape(node as ts.Expression, expected),
        ).length;
        if (found !== count) {
            this.contractError(
                root,
                `Expected ${label} (${expected}) ${count} time(s), found ${found}.`,
            );
        }
    }

    public assertExpressionShape(
        actual: ts.Expression,
        expectedSource: string,
        label: string,
    ): void {
        if (!this.expressionMatchesShape(actual, expectedSource)) {
            this.contractError(
                actual,
                `${label} changed; expected '${expectedSource}', found '${actual.getText(actual.getSourceFile())}'.`,
            );
        }
    }

    /** Compare the complete AST of a structurally specialized function body. */
    public assertFunctionBodyShape(
        declaration: ts.FunctionDeclaration,
        expectedBody: string,
        label: string,
    ): void {
        if (
            expectedBody.includes("new Error") &&
            this.hasCall(declaration, "ThrowLiteError")
        )
            expectedBody = encodePinnedErrorContracts(
                this,
                expectedBody,
                declaration,
            );
        const expectedFile = ts.createSourceFile(
            "body-contract.ts",
            `function expected() ${expectedBody}`,
            ts.ScriptTarget.Latest,
            true,
            ts.ScriptKind.TS,
        );
        const expected = expectedFile.statements[0];
        if (
            !expected ||
            !ts.isFunctionDeclaration(expected) ||
            !expected.body ||
            !declaration.body
        )
            throw new Error(`Invalid function body contract: ${label}.`);
        if (!sameSyntax(declaration.body, expected.body))
            this.contractError(
                declaration,
                `${label} changed; re-establish its complete structural specialization.`,
            );
    }

    /**
     * The first call to `calleeName`, whether the pin writes it as a bare
     * function or as a method on something.
     *
     * Both spellings are the same fact to a caller asserting a contract --
     * `device.createRenderPipeline({...})` and `align4(x)` are each "the pin
     * calls this" -- and `hasCall` already answers the question that way, so
     * the two would otherwise disagree about what a call is.
     */
    public callExpression(
        declaration: ts.Node,
        calleeName: string,
    ): ts.CallExpression {
        let result: ts.CallExpression | undefined;
        const visit = (node: ts.Node): void => {
            if (
                !result &&
                ts.isCallExpression(node) &&
                ((ts.isIdentifier(node.expression) &&
                    node.expression.text === calleeName) ||
                    (ts.isPropertyAccessExpression(node.expression) &&
                        node.expression.name.text === calleeName))
            ) {
                result = node;
            }
            ts.forEachChild(node, visit);
        };
        visit(declaration);
        if (!result) {
            this.contractError(declaration, `Expected call '${calleeName}'.`);
        }
        return result;
    }

    public callObjectArgument(
        declaration: ts.Node,
        calleeName: string,
        argumentIndex = 0,
    ): ts.ObjectLiteralExpression {
        const argument = this.callExpression(declaration, calleeName).arguments[
            argumentIndex
        ];
        if (!argument || !ts.isObjectLiteralExpression(argument)) {
            this.contractError(
                argument ?? declaration,
                `Expected call '${calleeName}' argument ${argumentIndex} to be an object literal.`,
            );
        }
        return argument;
    }

    public hasCall(declaration: ts.Node, calleeName: string): boolean {
        return this.hasNode(
            declaration,
            (node) =>
                ts.isCallExpression(node) &&
                ((ts.isIdentifier(node.expression) &&
                    node.expression.text === calleeName) ||
                    (ts.isPropertyAccessExpression(node.expression) &&
                        node.expression.name.text === calleeName)),
        );
    }

    public stringValue(expression: ts.Expression, file: ts.SourceFile): string {
        const unwrapped = this.unwrapExpression(expression);
        if (ts.isStringLiteralLike(unwrapped)) {
            return unwrapped.text;
        }
        if (ts.isTemplateExpression(unwrapped)) {
            return (
                unwrapped.head.text +
                unwrapped.templateSpans
                    .map((span) => {
                        const value = this.unwrapExpression(span.expression);
                        return (
                            (ts.isStringLiteralLike(value)
                                ? value.text
                                : String(this.numericValue(value, file))) +
                            span.literal.text
                        );
                    })
                    .join("")
            );
        }
        return this.contractError(
            unwrapped,
            `Expected string constant, found ${unwrapped.getText(file)}.`,
        );
    }

    /**
     * The `createShaderMaterial({ ... })` argument a pinned factory passes.
     *
     * Two families fold such a factory (`createLineMaterial`,
     * `createLinearDepthMaterial`) and both start here, so the reach is
     * stated once rather than per lowerer.
     */
    public pinnedShaderMaterialCall(
        modulePath: string,
        factory: string,
    ): ts.ObjectLiteralExpression {
        return this.callObjectArgument(
            this.functionDeclaration(modulePath, factory).declaration,
            "createShaderMaterial",
        );
    }

    /**
     * A pinned array literal of string constants, in its own order.
     *
     * The peer of `numericTuple` for the lists a pinned factory writes --
     * a `ShaderMaterial`'s attributes, its system-uniform names -- read
     * through `stringValue` so a template literal is accepted where the
     * pin writes one.
     */
    public stringArrayValue(
        expression: ts.Expression,
        file: ts.SourceFile,
    ): string[] {
        const array = this.unwrapExpression(expression);
        if (!ts.isArrayLiteralExpression(array)) {
            this.contractError(expression, "Expected a static string array.");
        }
        return array.elements.map((element) => this.stringValue(element, file));
    }

    public isNumberMaxValue(expression: ts.Expression): boolean {
        const unwrapped = this.unwrapExpression(expression);
        return (
            ts.isPropertyAccessExpression(unwrapped) &&
            ts.isIdentifier(unwrapped.expression) &&
            unwrapped.expression.text === "Number" &&
            unwrapped.name.text === "MAX_VALUE"
        );
    }

    /**
     * The member a pinned literal writes for `name` itself: its last explicit
     * writer. A later spread is the caller's contract (an intrinsic merges
     * `...options.textureOptions` over the pin's defaults); a later run-time
     * key that may write `name` is refused.
     */
    public propertyInitializer(
        object: ts.ObjectLiteralExpression,
        name: string,
    ): ts.Expression {
        const writer = lastWriter(
            objectLiteralMembers(object),
            name,
            () => false,
        );
        if (writer === "unknown")
            return this.contractError(
                object,
                `Expected object property '${name}' no run-time key may override.`,
            );
        return (
            writer?.value ??
            this.contractError(
                writer?.node ?? object,
                `Expected object property '${name}'.`,
            )
        );
    }

    /** `numericValue`, with a name resolving through the store's imports too. */
    public numericValue(
        expression: ts.Expression,
        file: ts.SourceFile,
    ): number {
        return numericValue(expression, file, {
            constant: (identifier) => constantOf(identifier),
        });
    }

    /**
     * The module-scope `const` a pinned module declares under a name, or the
     * one it imports under that name.
     *
     * The pin names a value the moment a second module needs it — the HDR
     * loader's LOD generation scale became `HDR_LOD_GENERATION_SCALE` in the
     * pipeline module beside it — and a constant is no less a compile-time
     * constant for having a name. Reading it where the pin declares it keeps
     * the value the pin's; refusing the name instead would have to be
     * answered by restating the number here, which is the copy that drifts.
     *
     * The name is the one the module's own scope binds; an import is
     * followed by the typed program, through a rename and re-exports.
     * `frozen` is `moduleScopeConstant`'s.
     */
    public pinnedConstant(
        module: ts.SourceFile | string,
        name: string,
        options: { frozen?: boolean } = {},
    ): PinnedConstant | undefined {
        const file =
            typeof module === "string" ? this.sourceFile(module) : module;
        const local = moduleScopeConstant(file, name, options);
        if (local) return { initializer: local, file };
        const imported = this.importedName(file, name);
        return imported ? constantOf(imported, options) : undefined;
    }

    /** The binding a module's named import introduces under `localName`. */
    private importedName(
        file: ts.SourceFile,
        localName: string,
    ): ts.Identifier | undefined {
        for (const statement of file.statements) {
            const bindings = ts.isImportDeclaration(statement)
                ? statement.importClause?.namedBindings
                : undefined;
            if (!bindings || !ts.isNamedImports(bindings)) continue;
            const element = bindings.elements.find(
                (candidate) => candidate.name.text === localName,
            );
            if (element) return element.name;
        }
        return undefined;
    }

    /** `pinnedConstant`, refusing when the module names no such constant. */
    private requiredConstant(
        module: ts.SourceFile | string,
        name: string,
        options: { frozen?: boolean },
    ): PinnedConstant {
        const constant = this.pinnedConstant(module, name, options);
        if (!constant) {
            this.contractError(
                typeof module === "string" ? this.sourceFile(module) : module,
                `Expected module-scope const '${name}'.`,
            );
        }
        return constant;
    }

    /** The number a pinned module-scope `const` states, folded. */
    public pinnedNumber(
        module: ts.SourceFile | string,
        name: string,
        options: { frozen?: boolean } = {},
    ): number {
        const { initializer, file } = this.requiredConstant(
            module,
            name,
            options,
        );
        return this.numericValue(initializer, file);
    }

    /**
     * A pinned function's `name = <number>` parameter default, at `index`:
     * the value every call that omits the argument takes, which the port
     * emits at those call sites rather than restating it.
     */
    public numericParameterDefault(
        declaration: ts.FunctionDeclaration,
        index: number,
        name: string,
    ): number {
        const parameter = declaration.parameters[index];
        const initializer =
            parameter?.initializer &&
            this.unwrapExpression(parameter.initializer);
        if (
            !parameter ||
            !ts.isIdentifier(parameter.name) ||
            parameter.name.text !== name ||
            !initializer ||
            !ts.isNumericLiteral(initializer)
        )
            return this.contractError(
                parameter ?? declaration,
                `Expected ${declaration.name?.text ?? "the function"}'s ` +
                    `parameter ${index + 1} to be \`${name} = <number>\`; ` +
                    "the port emits that default where a call omits it.",
            );
        return Number(initializer.text);
    }

    /** The string a pinned module-scope `const` states. */
    public pinnedString(modulePath: string, name: string): string {
        const { initializer, file } = this.requiredConstant(
            modulePath,
            name,
            {},
        );
        return this.stringValue(initializer, file);
    }

    /** The number an object literal states for a property, as a double literal. */
    public doubleProperty(
        object: ts.ObjectLiteralExpression,
        name: string,
    ): string {
        return this.doubleLiteral(
            this.numericValue(
                this.propertyInitializer(object, name),
                object.getSourceFile(),
            ),
        );
    }

    /** The only assignment `root` makes to a member `<object>.<member>`. */
    public soleMemberAssignment(
        root: ts.Node,
        member: string,
        message: string,
    ): ts.BinaryExpression {
        const assignments = this.findNodes(
            root,
            (node): node is ts.BinaryExpression =>
                ts.isBinaryExpression(node) &&
                node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                ts.isPropertyAccessExpression(node.left) &&
                node.left.name.text === member,
        );
        return assignments.length === 1
            ? assignments[0]!
            : this.contractError(root, message);
    }

    public moduleScopeConstant(
        file: ts.SourceFile,
        name: string,
    ): ts.Expression | undefined {
        return moduleScopeConstant(file, name);
    }

    /**
     * The initializer of a named property, wherever in a module, or a
     * function of one, it is written.
     *
     * `moduleScopeConstant` reaches a top-level `const`; this reaches a
     * property of an object literal nested anywhere inside one — the shape
     * `spotSupport._create` returns, whose `_stride` decides a data layout
     * both sides of the port read. The first match wins, and a module that
     * declares the name twice is a contract error at the caller rather than
     * a silent choice here.
     */
    public namedPropertyInitializer(
        scope: ts.Node,
        name: string,
    ): ts.Expression | undefined {
        let found: ts.Expression | undefined;
        const visit = (node: ts.Node): void => {
            if (found) return;
            if (
                ts.isPropertyAssignment(node) &&
                ts.isIdentifier(node.name) &&
                node.name.text === name
            ) {
                found = node.initializer;
                return;
            }
            ts.forEachChild(node, visit);
        };
        visit(scope);
        return found;
    }

    public nullishDefault(
        expression: ts.Expression,
    ): { left: ts.Expression; right: ts.Expression } | undefined {
        return nullishDefault(expression);
    }

    /**
     * The interface a pinned module declares under a name.
     *
     * The peer of `functionDeclaration` for the contracts that are types
     * rather than bodies. A pinned options interface is the only description
     * of an object this port hands a pinned factory — the package's bundled
     * declarations do not carry the internal ones — so reading its members is
     * how a supplied bag is checked against what the pin reads.
     */
    public interfaceDeclaration(
        modulePath: string,
        name: string,
    ): { file: ts.SourceFile; declaration: ts.InterfaceDeclaration } {
        const file = this.sourceFile(modulePath);
        const declaration = file.statements.find(
            (statement): statement is ts.InterfaceDeclaration =>
                ts.isInterfaceDeclaration(statement) &&
                statement.name.text === name,
        );
        if (!declaration) {
            throw new Error(
                `${modulePath} no longer declares interface '${name}'.`,
            );
        }
        return { file, declaration };
    }

    /**
     * The keys this port supplies for a pinned options object, against the
     * members the pin declares for it.
     *
     * These bags are untyped on this side — their members are pinned values,
     * so the object crosses over as a `Record<string, unknown>` — which makes
     * a RENAME silent: the old key is ignored and the new one destructures to
     * its parameter default. 1.25.0 folded `createPbrComposer`'s
     * `_toneMappingHelpers`/`_toneMappingCall` into one `_tm` record and every
     * composed PBR fragment came out with no tone mapping and no exposure,
     * which nothing at generation could see.
     *
     * An ADDED optional member is silent the same way: 1.37.0 moved the PBR
     * normal-map and spec-gloss WGSL behind three optional composer
     * dependencies, and leaving them unsupplied composed every normal-mapped
     * fragment without its normal map. So every supplied key must be
     * declared, and every declared key supplied or named in `omitted`, which
     * only an OPTIONAL member may be. A bag holding the scene's own options
     * passes `"any-optional"`: an option the scene left unset takes the pin's
     * default in the browser too.
     */
    public assertSuppliedOptions(
        modulePath: string,
        interfaceName: string,
        supplied: readonly string[],
        omitted: readonly string[] | "any-optional" = [],
    ): void {
        const { declaration } = this.interfaceDeclaration(
            modulePath,
            interfaceName,
        );
        const members = declaration.members.flatMap((member) => {
            const key = member.name
                ? this.propertyName(member.name)
                : undefined;
            return key === undefined
                ? []
                : [{ key, required: member.questionToken === undefined }];
        });
        const declared = new Set(members.map(({ key }) => key));
        const missing = members
            .filter(
                ({ key, required }) =>
                    !supplied.includes(key) &&
                    (required ||
                        (omitted !== "any-optional" && !omitted.includes(key))),
            )
            .map(({ key }) => key);
        const unread = [
            ...supplied,
            ...(omitted === "any-optional" ? [] : omitted),
        ].filter((key) => !declared.has(key));
        if (missing.length === 0 && unread.length === 0) return;
        this.contractError(
            declaration,
            `${interfaceName} declares [${[...declared].join(", ")}]; this ` +
                `port supplies [${[...supplied].sort().join(", ")}]. ` +
                (missing.length > 0
                    ? `Neither supplied nor omitted: ${missing.join(", ")}. `
                    : "") +
                (unread.length > 0
                    ? `Supplied but undeclared: ${unread.join(", ")}. `
                    : "") +
                "A dependency the pin reads and this port does not supply " +
                "takes its default silently, which is why the key set is " +
                "checked rather than the values.",
        );
    }

    public numericTuple(
        expression: ts.Expression,
        file: ts.SourceFile,
    ): [number, number, number] {
        const unwrapped = this.unwrapExpression(expression);
        if (
            !ts.isArrayLiteralExpression(unwrapped) ||
            unwrapped.elements.length !== 3
        ) {
            return this.contractError(
                unwrapped,
                `Expected three-element tuple, found ${unwrapped.getText(file)}.`,
            );
        }
        return [
            this.numericValue(unwrapped.elements[0]!, file),
            this.numericValue(unwrapped.elements[1]!, file),
            this.numericValue(unwrapped.elements[2]!, file),
        ];
    }

    public floatLiteral(value: number): string {
        return cppFloatLiteral(value);
    }

    /**
     * The same constant where the pinned value is a JavaScript number the
     * generated code must reach at that precision — camera scalars, and any
     * term a pinned writer computes before its single `Float32Array` store.
     */
    public doubleLiteral(value: number): string {
        return cppDoubleLiteral(value);
    }

    public cppColor3(values: [number, number, number]): string {
        return `Color3{${values.map((value) => this.floatLiteral(value)).join(", ")}}`;
    }

    public cppColor3d(values: [number, number, number]): string {
        return `Color3d{${values.map((value) => this.doubleLiteral(value)).join(", ")}}`;
    }

    public unwrapExpression(expression: ts.Expression): ts.Expression {
        return unwrapExpression(expression);
    }
}

let sharedPinned: LoweringContext | undefined;
interface PinnedAccesses {
    writes: ReadonlyMap<string, WriteSite[]>;
    members: ReadonlyMap<string, ts.PropertyAccessExpression[]>;
}
const accessIndexes = new WeakMap<LoweringContext, PinnedAccesses>();

/**
 * Whether `node` lies inside `owner`, by span rather than node identity:
 * a store may parse a module once per read.
 */
function within(node: ts.Node, owner: ts.Node): boolean {
    return (
        node.getSourceFile().fileName === owner.getSourceFile().fileName &&
        node.pos >= owner.pos &&
        node.end <= owner.end
    );
}

/**
 * The one context a process reads pinned facts through outside a scene's
 * own lowering, over `sharedUpstreamStore()`.
 *
 * A reader that folds a pinned default or declaration once per process
 * (the material, mesh and post-process defaults, the navigation agent
 * defaults, the option-kind survey) holds no state of its own, and a
 * `LoweringContext` holds none beyond its store, so they share this rather
 * than each caching a private one.
 */
export function sharedPinnedContext(): LoweringContext {
    sharedPinned ??= new LoweringContext(sharedUpstreamStore());
    return sharedPinned;
}

/**
 * The context over `store`: the shared one for the process's store, and a
 * context of its own for another (a test pointing at another tree). These
 * two are the only places a context is built outside tests.
 */
export function pinnedContextOver(store: UpstreamSourceStore): LoweringContext {
    return store === sharedUpstreamStore()
        ? sharedPinnedContext()
        : new LoweringContext(store);
}
