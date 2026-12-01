import ts from "typescript";
import {
    isBrowserOnlyHelperCall,
    isCanvasElement,
    type BrowserHelperFacts,
} from "../compiler/browser-helper-call.js";
import {
    CompilerSymbols,
    declaredInDomLibrary,
    libraryGlobal,
    resolvedSymbol,
} from "../compiler/symbols.js";
import {
    isValueReference,
    unwrapExpression,
    variableKind,
} from "../compiler/syntax.js";
import { unionMembers } from "../compiler/type-facts.js";
import type { NativeHostUi } from "../compiler/types.js";

/**
 * The browser-only helper calls the IR erases, as the entry compiler
 * erases them (`isBrowserOnlyHelperCall`): a call to a function of a
 * module naming no pinned API, over the canvas's unobserved metadata or
 * browser values, whose result has no native data (the demos'
 * `installFetchProgress`). The IR's facts are the checker's alone and
 * conservative: an argument typed by the DOM holds native state, any data
 * property of the result is native data, and no other argument is browser
 * input, so the IR erases no call the entry compiler keeps.
 *
 * An erased call lowers to nothing; so does a `const` holding its result
 * and each call of a method on it, and so does a function whose every
 * reference is an erased call or lies in such a function's body. Any other
 * read of an erased result refuses.
 */
export class BrowserHelperErasure {
    private readonly facts: BrowserHelperFacts;
    private readonly calls = new Map<ts.CallExpression, boolean>();
    private readonly erasedFunctions = new Set<ts.Node>();
    private readonly erasedResults = new Set<ts.Node>();
    /** The expressions lowered to nothing, as the entry compiler records them (`erasedBrowserExpressions`). */
    public readonly erased: ts.Node[] = [];

    public constructor(
        private readonly checker: ts.TypeChecker,
        program: ts.Program,
        modules: readonly ts.SourceFile[],
        hostUi: NativeHostUi | undefined,
    ) {
        const symbols = new CompilerSymbols(checker);
        this.facts = {
            checker,
            sourceFiles: program.getSourceFiles(),
            hostUi,
            unwrap: unwrapExpression,
            libraryGlobal: (expression) => libraryGlobal(checker, expression),
            valueSymbol: (identifier) => symbols.valueSymbol(identifier),
            importedName: (identifier) => symbols.importedName(identifier),
            isCanvasElement: (expression) =>
                isCanvasElement(checker, expression),
            holdsNativeState: (argument) =>
                unionMembers(checker.getTypeAtLocation(argument)).some(
                    (member) => declaredInDomLibrary(member.getSymbol()),
                ),
            isNativeData: () => true,
            isBrowserInput: () => false,
            isHelperArgument: () => false,
            isNullableClassFactoryCall: () => false,
            utilitySources: new Map(),
        };
        this.findErasedFunctions(modules);
    }

    /** Whether a call (or an awaited one) is an erased helper call. */
    public erasesCall(expression: ts.Expression): boolean {
        const unwrapped = unwrapExpression(expression);
        const call = ts.isAwaitExpression(unwrapped)
            ? unwrapExpression(unwrapped.expression)
            : unwrapped;
        if (!ts.isCallExpression(call)) return false;
        let erased = this.calls.get(call);
        if (erased === undefined) {
            erased = isBrowserOnlyHelperCall(this.facts, call);
            this.calls.set(call, erased);
        }
        return erased;
    }

    /** Whether a function declaration lowers to nothing: every reference to it is erased. */
    public erasesFunction(declaration: ts.FunctionDeclaration): boolean {
        return this.erasedFunctions.has(declaration);
    }

    /**
     * Whether a variable declaration holds an erased call's result, which
     * it then records; refuses (`refuse`) one that is not `const`.
     */
    public erasesResult(
        declaration: ts.VariableDeclaration,
        refuse: (node: ts.Node, construct: string) => never,
    ): boolean {
        if (
            !declaration.initializer ||
            !this.erasesCall(declaration.initializer)
        )
            return false;
        if (
            !ts.isIdentifier(declaration.name) ||
            variableKind(declaration) !== "const"
        )
            refuse(
                declaration,
                "an erased browser helper's result held other than in a const",
            );
        this.erasedResults.add(declaration);
        this.erased.push(unwrapExpression(declaration.initializer));
        return true;
    }

    /** Whether a name reads an erased call's result. */
    public readsErasedResult(identifier: ts.Identifier): boolean {
        const declaration = resolvedSymbol(
            this.checker,
            identifier,
        )?.valueDeclaration;
        return declaration !== undefined && this.erasedResults.has(declaration);
    }

    /** Whether a statement's expression is an erased call, or a method call on an erased result. */
    public erasesStatement(expression: ts.Expression): boolean {
        const call = unwrapExpression(expression);
        const callee = ts.isCallExpression(call)
            ? unwrapExpression(call.expression)
            : undefined;
        const receiver =
            callee && ts.isPropertyAccessExpression(callee)
                ? unwrapExpression(callee.expression)
                : undefined;
        const erased =
            this.erasesCall(expression) ||
            (receiver !== undefined &&
                ts.isIdentifier(receiver) &&
                this.readsErasedResult(receiver));
        if (erased) this.erased.push(call);
        return erased;
    }

    /**
     * The function declarations every reference of which is an erased
     * call's callee or lies in the body of an erased function, to a fixed
     * point (a browser helper's own helpers).
     */
    private findErasedFunctions(modules: readonly ts.SourceFile[]): void {
        const references = new Map<ts.FunctionDeclaration, ts.Identifier[]>();
        const visit = (node: ts.Node): void => {
            if (ts.isIdentifier(node) && isValueReference(node)) {
                const declaration = this.facts
                    .valueSymbol(node)
                    ?.declarations?.find(ts.isFunctionDeclaration);
                if (declaration?.body) {
                    const list = references.get(declaration) ?? [];
                    list.push(node);
                    references.set(declaration, list);
                }
            }
            ts.forEachChild(node, visit);
        };
        for (const module of modules) visit(module);
        const erasedReference = (reference: ts.Identifier): boolean => {
            const call = reference.parent;
            if (
                ts.isCallExpression(call) &&
                unwrapExpression(call.expression) === reference &&
                this.erasesCall(call)
            )
                return true;
            for (let node: ts.Node = reference; node.parent; node = node.parent)
                if (this.erasedFunctions.has(node.parent)) return true;
            return false;
        };
        for (let changed = true; changed;) {
            changed = false;
            for (const [declaration, list] of references)
                if (
                    !this.erasedFunctions.has(declaration) &&
                    list.length > 0 &&
                    list.every(erasedReference)
                ) {
                    this.erasedFunctions.add(declaration);
                    changed = true;
                }
        }
    }
}
