import { EmissionSet } from "./emission-transaction.js";
import type { LoweringServices } from "./lowering-services.js";
import { declaredSymbol } from "./symbols.js";
// `Math.random = <arrow>`: the deterministic seed a scene installs before
// stepping a node-particle simulation.
//
// For frozen simulations, this is the one place scene text travels to
// generation rather than being lowered, and the reason is specific: the
// simulation it seeds is EXECUTED by the pin under the browser
// (`src/pinned-node-particle.ts`), so the sequence has to be drawn by the
// same function in the same engine. An arrow moved verbatim into the driver
// draws an identical sequence by construction; anything restated here --
// even a faithful transcription -- would only agree until the scene changed
// it, and the corpus seeds through `Math.sin`, which is not reproducible off
// V8 anyway.
//
// In that path the assignment lowers to nothing native. It parameterizes the bake and
// nothing else, which is only sound while no lowered code answers
// `Math.random`: the native runtime would answer with the pinned mulberry32
// and disagree with the browser. `assertDeterministicRandomUnreached` is
// that check, run once the whole entry has been walked.
// Provider-backed sets instead run the authored callback and simulation
// natively, so their random assignments install native closures and saved
// random functions retain their JavaScript identity and captured state.
// `Math.random = <arrow>`: the deterministic seed a scene installs before
// stepping a node-particle simulation.
//
// For frozen simulations, this is the one place scene text travels to
// generation rather than being lowered, and the reason is specific: the
// simulation it seeds is EXECUTED by the pin under the browser
// (`src/pinned-node-particle.ts`), so the sequence has to be drawn by the
// same function in the same engine. An arrow moved verbatim into the driver
// draws an identical sequence by construction; anything restated here --
// even a faithful transcription -- would only agree until the scene changed
// it, and the corpus seeds through `Math.sin`, which is not reproducible off
// V8 anyway.
//
// In that path the assignment lowers to nothing native. It parameterizes the bake and
// nothing else, which is only sound while no lowered code answers
// `Math.random`: the native runtime would answer with the pinned mulberry32
// and disagree with the browser. `assertDeterministicRandomUnreached` is
// that check, run once the whole entry has been walked.
// Provider-backed sets instead run the authored callback and simulation
// natively, so their random assignments install native closures and saved
// random functions retain their JavaScript identity and captured state.
import ts from "typescript";
import {
    isTypeOnlyWrapper,
    bindingNameIdentifiers,
    isValueReference,
} from "./syntax.js";

export interface DeterministicRandomContext extends Pick<
    LoweringServices,
    | "libraryGlobal"
    | "sceneManifest"
    | "bindings"
    | "compileForDataSink"
    | "emit"
    | "fail"
> {}

/** Whether an expression is the bare `Math.random` function reference. */
export function isDeterministicRandomRead(
    context: Pick<DeterministicRandomContext, "libraryGlobal">,
    expression: ts.Expression,
): boolean {
    return (
        ts.isPropertyAccessExpression(expression) &&
        context.libraryGlobal(expression.expression) === "Math" &&
        expression.name.text === "random"
    );
}

/** TypeScript-only expression forms an arrow's text may not carry. */
function refuseTypeSyntax(
    context: Pick<DeterministicRandomContext, "fail">,
    arrow: ts.ArrowFunction,
): void {
    const visit = (node: ts.Node): void => {
        if (isTypeOnlyWrapper(node) || ts.isTypeNode(node)) {
            context.fail(
                node,
                "A deterministic Math.random arrow travels to generation as " +
                    "the JavaScript it is; TypeScript-only syntax inside it " +
                    "is not lowered.",
            );
        }
        ts.forEachChild(node, visit);
    };
    ts.forEachChild(arrow, visit);
}

/**
 * The locals an arrow closes over, in declaration order, each as the `let`
 * the driver re-declares.
 *
 * The seed is state: `seed++` inside the arrow reads and writes a variable
 * the scene declared beside it, so the driver needs that declaration too.
 * Only a numeric literal initializer is accepted -- anything else is a value
 * this compiler would have to compute, which is lowering rather than
 * moving.
 */
function capturedDeclarations(
    context: Pick<DeterministicRandomContext, "libraryGlobal" | "fail">,
    arrow: ts.ArrowFunction | ts.FunctionDeclaration,
    checker: ts.TypeChecker,
): string[] {
    const captured: Array<{
        declaration: ts.VariableDeclaration;
        name: ts.Identifier;
        initializer: ts.NumericLiteral;
    }> = [];
    const declared = new EmissionSet<ts.Symbol>();
    const collectDeclared = (node: ts.Node): void => {
        // A factory's parameters are bound by the call, and its own name
        // binds the declaration itself; neither is closed over.
        if (ts.isVariableDeclaration(node) || ts.isParameter(node))
            for (const name of bindingNameIdentifiers(node.name)) {
                const symbol = declaredSymbol(checker, name);
                if (symbol) declared.add(symbol);
            }
        if (ts.isFunctionDeclaration(node) && node.name) {
            const symbol = declaredSymbol(checker, node.name);
            if (symbol) declared.add(symbol);
        }
        ts.forEachChild(node, collectDeclared);
    };
    collectDeclared(arrow);

    const visit = (node: ts.Node): void => {
        if (ts.isIdentifier(node)) {
            if (!isValueReference(node)) return;
            if (context.libraryGlobal(node) === "Math") return;
            // The arrow's own lexical locals: an imported name is not a
            // declaration beside it the driver can re-declare.
            const symbol = declaredSymbol(checker, node);
            if (!symbol || declared.has(symbol)) return;
            const declaration = symbol.valueDeclaration;
            if (
                !declaration ||
                !ts.isVariableDeclaration(declaration) ||
                !ts.isIdentifier(declaration.name) ||
                !declaration.initializer ||
                !ts.isNumericLiteral(declaration.initializer)
            ) {
                context.fail(
                    node,
                    `A deterministic Math.random arrow may close over ` +
                        `numeric locals only; '${node.text}' is not one.`,
                );
            }
            if (
                !captured.some((capture) => capture.declaration === declaration)
            ) {
                captured.push({
                    declaration,
                    name: declaration.name,
                    initializer: declaration.initializer,
                });
            }
            return;
        }
        ts.forEachChild(node, visit);
    };
    ts.forEachChild(arrow, visit);

    return captured
        .sort((left, right) => left.declaration.pos - right.declaration.pos)
        .map(({ name, initializer }) => {
            return `let ${name.text} = ` + `${initializer.text};`;
        });
}

/**
 * Record `Math.random = original`: the scene closing the seeded window it
 * opened. The driver restores the generator it saved, so pinned code after
 * this point draws from the browser's own again.
 */
export function recordDeterministicRandomRestore(
    context: Pick<DeterministicRandomContext, "sceneManifest">,
): void {
    context.sceneManifest.reachedNodeParticles.steps.push({
        op: "random-restore",
    });
}

/**
 * Record `Math.random = <arrow>` as a frozen bake's seed: the arrow's text
 * and the numeric locals it closes over travel to the driver, which runs
 * them before the steps that follow; the assignment lowers to nothing.
 */
export function recordDeterministicRandomArrow(
    context: Pick<
        DeterministicRandomContext,
        "libraryGlobal" | "sceneManifest" | "fail"
    >,
    expression: ts.BinaryExpression,
    checker: ts.TypeChecker,
): void {
    if (!ts.isArrowFunction(expression.right)) {
        context.fail(
            expression,
            "Math.random is replaced by an arrow function, a call to a " +
                "module-level factory returning one, or not at all.",
        );
    }
    if (context.sceneManifest.reachedNodeParticles.sets.length === 0) {
        context.fail(
            expression,
            "Math.random is replaceable only as the deterministic seed of a " +
                "node-particle simulation generation executes; nothing else " +
                "reads it at generation.",
        );
    }
    const arrow = expression.right;
    if (arrow.parameters.length > 0 || arrow.typeParameters) {
        context.fail(
            arrow,
            "A deterministic Math.random arrow takes no parameters.",
        );
    }
    refuseTypeSyntax(context, arrow);
    context.sceneManifest.reachedNodeParticles.steps.push({
        op: "random",
        declarations: capturedDeclarations(context, arrow, checker),
        arrow: arrow.getText(),
    });
}
