/**
 * A property animation group's plain-record target, as the entry compiler
 * lowers one (`PropertyAnimationTargetLowerer`'s callback targets): each
 * path a scalar track, its write walking the record's owners off the root
 * at every sample and storing the number, its identity the final owner.
 */
import ts from "typescript";
import { resolvePropertyAnimationPath } from "../compiler/property-animation.js";
import { holdsOnly, recordObjectType } from "../compiler/type-facts.js";
import { stringLiteral } from "../cpp-literals.js";
import type { IrExpression } from "./model.js";
import { engineHandleKind } from "./storage.js";

/** One animated path of a record target: the owners its write walks, and the property it stores. */
export interface RecordAnimationPath {
    readonly path: string;
    readonly owners: readonly string[];
    readonly property: string;
}

/**
 * The paths of a group over `target` where it is a plain record: each a
 * scalar track (`resolvePropertyAnimationPath`) through records its type
 * declares to a mutable number. Undefined for another target (an engine
 * object's, or none).
 */
export function recordAnimationPaths(
    checker: ts.TypeChecker,
    target: IrExpression | undefined,
    paths: readonly string[],
    refuse: (message: string) => never,
): readonly RecordAnimationPath[] | undefined {
    if (
        !target ||
        engineHandleKind(target.type) ||
        !recordObjectType(checker, target.type)
    )
        return undefined;
    return paths.map((path) => {
        const owners = path.split(".");
        const property = owners.pop()!;
        if (resolvePropertyAnimationPath(path)?.stride !== 1)
            refuse(
                `Property animation path '${path}' requires a scalar track for a numeric data field.`,
            );
        let owner = target.type;
        for (const segment of owners) {
            const member = checker.getPropertyOfType(owner, segment);
            owner = member
                ? checker.getNonNullableType(checker.getTypeOfSymbol(member))
                : refuse(
                      `Property animation target has no record path '${owners.join(".")}'.`,
                  );
            if (engineHandleKind(owner) || !recordObjectType(checker, owner))
                refuse(
                    `Property animation path '${path}' walks through '${segment}', which is not a plain record.`,
                );
        }
        const field = checker.getPropertyOfType(owner, property);
        const readonly = field?.declarations?.some(
            (declaration) =>
                (ts.getCombinedModifierFlags(declaration) &
                    ts.ModifierFlags.Readonly) !==
                0,
        );
        if (
            !field ||
            readonly ||
            !holdsOnly(checker.getTypeOfSymbol(field), ["number"])
        )
            refuse(
                `Property animation path '${path}' must end at a mutable numeric data field.`,
            );
        return { path, owners, property };
    });
}

/**
 * A record target's `bbl::PropertyAnimationTarget` over `root` (a
 * `bbl::ir::Value` it holds): its writer stores each sample at the path,
 * its identity is the path's final owner object.
 */
export function recordAnimationTargetCpp(
    root: string,
    { path, owners, property }: RecordAnimationPath,
): string {
    const owner = owners.reduce(
        (object, segment, index) =>
            `bbl::ir::get(${object}, ${stringLiteral(segment)}, caches[${index}])`,
        "std::get<0>(environment)",
    );
    // The caches of the reads a closure makes: the writer's owners and its
    // store; the identity's owners only, none for the root's own field.
    const closure = (signature: string, caches: number, body: string): string =>
        `bbl::js::make_closure(std::tuple<bbl::ir::Value>{${root}}, []([[maybe_unused]] auto& environment, ${signature} { ${caches === 0 ? "" : `std::array<bbl::ir::PropertyCache, ${caches}> caches{}; `}${body} })`;
    return (
        `bbl::PropertyAnimationTarget{bbl::PropertyAnimationTargetKind::callback, {}, 0u, ` +
        `${closure("float value)", owners.length + 1, `bbl::ir::set(${owner}, ${stringLiteral(property)}, bbl::ir::Value(static_cast<double>(value)), caches[${owners.length}]);`)}, ` +
        `nullptr, ${stringLiteral(property)}, ` +
        closure(
            "bool retain) -> bbl::PropertyAnimationIdentity",
            owners.length,
            `const bbl::ir::Value owner = ${owner}; const auto* object = owner.get_if<bbl::ir::ObjectRef>(); if (!object) throw std::runtime_error(${stringLiteral(`Property animation path '${path}' requires an object owner.`)}); return bbl::property_animation_identity(*object, retain);`,
        ) +
        `}`
    );
}
