import type { LoweringServices } from "../lowering-services.js";
import ts from "typescript";
import { argumentAt } from "../syntax.js";
import type { Value } from "../types.js";
import {
    validateObjectProperties,
    type ObjectValidationContext,
} from "../option-helpers.js";
import type { PhysicsIntrinsicContext } from "./physics.js";

interface CharacterOptionsContext
    extends
        ObjectValidationContext,
        Pick<
            LoweringServices,
            | "expectObjectLiteral"
            | "objectProperty"
            | "compileNumber"
            | "fail"
            | "propertyName"
        > {}

export interface CharacterIntrinsicContext
    extends
        CharacterOptionsContext,
        Pick<
            LoweringServices,
            | "allocateTemporaryCppName"
            | "emit"
            | "expectArgumentCount"
            | "callbacks"
            | "compileVec3"
            | "compileBoolean"
            | "registerNativeBinding"
        > {}

/**
 * The pin's character controller (`bbl::character`, lowered from it) as
 * both pipelines spell it: its creation and capsule options, its vector
 * setters and getters, and its trigger-collision subscription.
 */
export const CHARACTER_CONTROLLER = {
    options: ["capsuleHeight", "capsuleRadius"],
    optionsRefusal:
        "Character options must describe the capsule height and radius.",
    features: [
        "physics:character-controller",
        "physics:world",
        "mesh:transform-node",
    ],
    /** `options(height, radius)`, each a double or absent. */
    optionsCpp: (option: (name: string) => string | undefined): string =>
        `bbl::character::options(${["capsuleHeight", "capsuleRadius"]
            .map((name) => {
                const value = option(name);
                return value === undefined
                    ? "bbl::js::Nullable<double>{}"
                    : `bbl::js::Nullable<double>{${value}}`;
            })
            .join(", ")})`,
    createCpp: (world: string, position: string, options: string): string =>
        `bbl::character::create_physics_character_controller(${world}, ${position}, ${options})`,
    vectorSetters: ["moveWithCollisions", "setPosition", "setVelocity"],
    /** A vector setter of the controller, given a `bbl::Vec3d`. */
    setterCpp: (owner: string, name: string, vector: string): string =>
        `${owner}->${name}(bbl::character::vector(${vector}))`,
    vectorGetters: ["getPosition", "getVelocity"],
    /** A vector getter of the controller: the pin's `Ref<Vec3>`. */
    getterCpp: (owner: string, name: string): string => `${owner}->${name}()`,
    /** `onTriggerCollisionObservable.add(callback)`: its remover. */
    observerAddCpp: (owner: string, callback: string): string =>
        `${owner}->onTriggerCollisionObservable.add(${callback})`,
} as const;

function options(
    context: CharacterOptionsContext,
    expression: ts.Expression,
): string {
    const object = context.expectObjectLiteral(expression);
    validateObjectProperties(
        context,
        object,
        CHARACTER_CONTROLLER.options,
        CHARACTER_CONTROLLER.optionsRefusal,
    );
    return CHARACTER_CONTROLLER.optionsCpp((name) => {
        const value = context.objectProperty(object, name);
        return value && context.compileNumber(value, "double");
    });
}

function characterVectorValue(
    cpp: string,
    nativeCaptures: Value["nativeCaptures"] = [],
): Value<"record"> {
    return {
        kind: "record",
        cpp: "",
        recordProperties: Object.fromEntries(
            ["x", "y", "z"].map((axis) => [
                axis,
                {
                    kind: "number",
                    cpp: `${cpp}->${axis}`,
                    nativeCaptures,
                } satisfies Value,
            ]),
        ),
    };
}

/** Preserve the Vec3 reference returned by the pin before another expression can rebind its controller. */
function retainCharacterVector(
    context: Pick<
        LoweringServices,
        "allocateTemporaryCppName" | "emit" | "registerNativeBinding"
    >,
    cpp: string,
): Value {
    const owner = context.allocateTemporaryCppName("character_vector");
    context.emit({
        kind: "declaration",
        type: "const bbl::js::Ref<bbl::character::Vec3>",
        name: owner,
        initializer: cpp,
        attributes: "[[maybe_unused]] ",
    });
    return {
        ...characterVectorValue(owner, [context.registerNativeBinding(owner)]),
        retainedNativeRecord: true,
    };
}

export function compileCharacterIntrinsic(
    context: PhysicsIntrinsicContext,
    name: string,
    call: ts.CallExpression,
): Value | undefined {
    if (name === "createPhysicsCharacterController") {
        context.expectArgumentCount(call, 3, 3);
        const world = context.compileValue(argumentAt(call, 0));
        context.expectKind(world, "physics-world", argumentAt(call, 0));
        for (const feature of CHARACTER_CONTROLLER.features)
            context.reachFeature(feature, call);
        return {
            kind: "physics-character-controller",
            cpp: CHARACTER_CONTROLLER.createCpp(
                world.cpp,
                context.compileVec3(argumentAt(call, 1), "double"),
                options(context, argumentAt(call, 2)),
            ),
            dataType: {
                kind: "handle",
                handle: "physics-character-controller",
            },
            ...(world.engineCpp ? { engineCpp: world.engineCpp } : {}),
        };
    }
    if (name === "getPhysicsCharacterControllerBody") {
        context.expectArgumentCount(call, 1, 1);
        const controller = context.compileValue(argumentAt(call, 0));
        context.expectKind(
            controller,
            "physics-character-controller",
            argumentAt(call, 0),
        );
        return {
            kind: "physics-body",
            cpp: `${controller.cpp}->getBody()->value`,
            ...(controller.engineCpp
                ? { engineCpp: controller.engineCpp }
                : {}),
        };
    }
}

export function compileCharacterMethod(
    context: CharacterIntrinsicContext,
    call: ts.CallExpression,
    owner: Value,
    name: string,
): Value | undefined {
    if (owner.kind === "physics-character-observable") {
        if (name !== "add")
            context.fail(
                call,
                `Character observable method '${name}' is not represented.`,
            );
        context.expectArgumentCount(call, 1, 1);
        return {
            kind: "data",
            cpp: CHARACTER_CONTROLLER.observerAddCpp(
                owner.cpp,
                context.callbacks.compilePhysicsCharacterCallback(
                    argumentAt(call, 0),
                ),
            ),
            dataType: { kind: "function", parameters: [] },
        };
    }
    if (owner.kind !== "physics-character-controller") return;
    if (
        (CHARACTER_CONTROLLER.vectorSetters as readonly string[]).includes(name)
    ) {
        context.expectArgumentCount(call, 1, 1);
        return {
            kind: "void",
            cpp: CHARACTER_CONTROLLER.setterCpp(
                owner.cpp,
                name,
                context.compileVec3(argumentAt(call, 0), "double"),
            ),
        };
    }
    if (
        (CHARACTER_CONTROLLER.vectorGetters as readonly string[]).includes(name)
    ) {
        context.expectArgumentCount(call, 0, 0);
        return retainCharacterVector(
            context,
            CHARACTER_CONTROLLER.getterCpp(owner.cpp, name),
        );
    }
    if (name === "getBody") {
        context.expectArgumentCount(call, 0, 0);
        return {
            kind: "physics-body",
            cpp: `${owner.cpp}->getBody()->value`,
            ...(owner.engineCpp ? { engineCpp: owner.engineCpp } : {}),
        };
    }
    if (name === "setShapeOptions") {
        context.expectArgumentCount(call, 1, 2);
        return {
            kind: "void",
            cpp: `${owner.cpp}->setShapeOptions(${options(context, argumentAt(call, 0))}${call.arguments[1] ? `, ${context.compileBoolean(call.arguments[1])}` : ""})`,
        };
    }
    if (name === "dispose") {
        context.expectArgumentCount(call, 0, 0);
        return { kind: "void", cpp: `${owner.cpp}->dispose()` };
    }
    context.fail(
        call,
        `Character method '${name}' has no represented scene value projection.`,
    );
}

export function readCharacterProperty(
    context: PhysicsIntrinsicContext,
    owner: Value,
    name: string,
): Value | undefined {
    if (owner.kind !== "physics-character-controller") return;
    if (name === "onTriggerCollisionObservable")
        return {
            kind: "physics-character-observable",
            cpp: owner.cpp,
            ...(owner.engineCpp ? { engineCpp: owner.engineCpp } : {}),
        };
    if (
        [
            "keepDistance",
            "keepContactTolerance",
            "maxCastIterations",
            "penetrationRecoverySpeed",
            "staticFriction",
            "dynamicFriction",
            "maxSlopeCosine",
            "maxCharacterSpeedForSolver",
            "characterStrength",
            "acceleration",
            "maxAcceleration",
            "characterMass",
        ].includes(name)
    )
        return { kind: "number", cpp: `${owner.cpp}->${name}` };
    if (name === "up")
        return retainCharacterVector(context, `${owner.cpp}->up`);
}
