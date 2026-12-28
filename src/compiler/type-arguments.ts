import ts from "typescript";
import { isTypeReference, callSignatures, unionMembers } from "./type-facts.js";

/**
 * Whether a type spells a type parameter anywhere in it: bare, as a union or
 * intersection member, as a reference's argument or as a function type's
 * parameter or result. Read off the checker's type alone.
 */
function mentionsTypeParameter(
    checker: ts.TypeChecker,
    type: ts.Type,
    seen: Set<ts.Type> = new Set(),
): boolean {
    if (seen.has(type)) {
        return false;
    }
    seen.add(type);
    if ((type.flags & ts.TypeFlags.TypeParameter) !== 0) {
        return true;
    }
    if (type.isUnionOrIntersection()) {
        return type.types.some((member) =>
            mentionsTypeParameter(checker, member, seen),
        );
    }
    if ((type.flags & ts.TypeFlags.Object) === 0) {
        return false;
    }
    if (
        isTypeReference(type) &&
        checker
            .getTypeArguments(type)
            .some((argument) => mentionsTypeParameter(checker, argument, seen))
    ) {
        return true;
    }
    return callSignatures(checker, type, "exact").some(
        (signature) =>
            signature
                .getParameters()
                .some((parameter) =>
                    mentionsTypeParameter(
                        checker,
                        checker.getTypeOfSymbol(parameter),
                        seen,
                    ),
                ) ||
            mentionsTypeParameter(checker, signature.getReturnType(), seen),
    );
}

/** The generic declaration a type reference instantiates (`Promise` of `Promise<T>`). */
function referenceTarget(type: ts.Type): ts.Type | undefined {
    return isTypeReference(type) ? type.target : undefined;
}

/** Structural matching of a declared (parameterized) type against an instantiated one. */
export class TypeUnifier {
    /**
     * The (pattern, actual) pairs already matched, by type identity.
     * Scratch of one unification, discarded with it.
     */
    private readonly visited = new Map<ts.Type, Set<ts.Type>>();

    public constructor(
        private readonly checker: ts.TypeChecker,
        private readonly symbols: ReadonlySet<ts.Symbol>,
        private readonly bindings: Map<ts.Symbol, ts.Type>,
    ) {}

    /** Matches each parameter `pattern` declares with the one of `actual` in its place. */
    public unifyParameters(pattern: ts.Signature, actual: ts.Signature): void {
        const counterparts = actual.getParameters();
        pattern.getParameters().forEach((parameter, index) => {
            const counterpart = counterparts[index];
            if (counterpart)
                this.unify(
                    this.checker.getTypeOfSymbol(parameter),
                    this.checker.getTypeOfSymbol(counterpart),
                );
        });
    }

    public unify(pattern: ts.Type, actual: ts.Type): void {
        if (pattern === actual) {
            return;
        }
        const seen = this.visited.get(pattern) ?? new Set<ts.Type>();
        if (seen.has(actual)) {
            return;
        }
        seen.add(actual);
        this.visited.set(pattern, seen);
        if ((pattern.flags & ts.TypeFlags.TypeParameter) !== 0) {
            const symbol = pattern.symbol;
            if (
                symbol &&
                this.symbols.has(symbol) &&
                !this.bindings.has(symbol) &&
                !(
                    (actual.flags & ts.TypeFlags.TypeParameter) !== 0 &&
                    actual.symbol === symbol
                )
            ) {
                this.bindings.set(symbol, actual);
            }
            return;
        }
        if (pattern.isUnion()) {
            this.unifyUnion(pattern, actual);
            return;
        }
        if (
            (pattern.flags & ts.TypeFlags.Object) === 0 ||
            (actual.flags & ts.TypeFlags.Object) === 0
        ) {
            return;
        }
        if (
            isTypeReference(pattern) &&
            isTypeReference(actual) &&
            pattern.target === actual.target
        ) {
            const patternArguments = this.checker.getTypeArguments(pattern);
            const actualArguments = this.checker.getTypeArguments(actual);
            patternArguments.forEach((argument, index) => {
                const counterpart = actualArguments[index];
                if (counterpart) this.unify(argument, counterpart);
            });
            return;
        }
        const patternSignature = callSignatures(
            this.checker,
            pattern,
            "exact",
        )[0];
        const actualSignature = callSignatures(
            this.checker,
            actual,
            "exact",
        )[0];
        if (patternSignature && actualSignature) {
            this.unifyParameters(patternSignature, actualSignature);
            this.unify(
                patternSignature.getReturnType(),
                actualSignature.getReturnType(),
            );
            return;
        }
        for (const property of this.checker.getPropertiesOfType(pattern)) {
            const counterpart = this.checker.getPropertyOfType(
                actual,
                property.name,
            );
            if (counterpart) {
                this.unify(
                    this.checker.getTypeOfSymbol(property),
                    this.checker.getTypeOfSymbol(counterpart),
                );
            }
        }
    }

    /**
     * `T | undefined` against `number | undefined`: the members the pattern
     * spells concretely are matched away, and one remaining type parameter
     * binds to what is left. An object member that mentions a type parameter
     * (`{ kind: "restore"; save: S }`) unifies with the one actual member
     * whose other properties it matches.
     */
    private unifyUnion(pattern: ts.UnionType, actual: ts.Type): void {
        const actualMembers = [...unionMembers(actual)];
        const parameters: ts.Type[] = [];
        const generic: ts.Type[] = [];
        for (const member of pattern.types) {
            if ((member.flags & ts.TypeFlags.TypeParameter) !== 0) {
                parameters.push(member);
                continue;
            }
            const matched = actualMembers.findIndex((candidate) =>
                this.sameType(candidate, member),
            );
            if (matched >= 0) {
                actualMembers.splice(matched, 1);
            } else if (
                (member.flags & ts.TypeFlags.Object) !== 0 &&
                (mentionsTypeParameter(this.checker, member) ||
                    this.checker
                        .getPropertiesOfType(member)
                        .some((property) =>
                            mentionsTypeParameter(
                                this.checker,
                                this.checker.getTypeOfSymbol(property),
                            ),
                        ))
            ) {
                generic.push(member);
            }
        }
        for (const member of generic) {
            // `Promise<T>` against `A | B | Promise<X>`: the one actual member
            // instantiating the same generic declaration is its counterpart.
            const target = referenceTarget(member);
            const instances = target
                ? actualMembers.filter(
                      (candidate) => referenceTarget(candidate) === target,
                  )
                : [];
            if (instances.length === 1) {
                actualMembers.splice(actualMembers.indexOf(instances[0]!), 1);
                this.unify(member, instances[0]!);
                continue;
            }
            const fixed = this.checker
                .getPropertiesOfType(member)
                .filter(
                    (property) =>
                        !mentionsTypeParameter(
                            this.checker,
                            this.checker.getTypeOfSymbol(property),
                        ),
                );
            const candidates = actualMembers.filter(
                (candidate) =>
                    (candidate.flags & ts.TypeFlags.Object) !== 0 &&
                    fixed.every((property) => {
                        const counterpart = this.checker.getPropertyOfType(
                            candidate,
                            property.name,
                        );
                        return (
                            counterpart !== undefined &&
                            this.sameType(
                                this.checker.getTypeOfSymbol(counterpart),
                                this.checker.getTypeOfSymbol(property),
                            )
                        );
                    }),
            );
            if (candidates.length !== 1) continue;
            actualMembers.splice(actualMembers.indexOf(candidates[0]!), 1);
            this.unify(member, candidates[0]!);
        }
        if (parameters.length === 1 && actualMembers.length === 1) {
            this.unify(parameters[0]!, actualMembers[0]!);
        }
    }

    private sameType(left: ts.Type, right: ts.Type): boolean {
        return (
            left === right ||
            (this.checker.isTypeAssignableTo(left, right) &&
                this.checker.isTypeAssignableTo(right, left))
        );
    }
}
