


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





