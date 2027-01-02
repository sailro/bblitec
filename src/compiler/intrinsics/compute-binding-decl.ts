import {
    computeBindingFactories,
    computeBindingOptionFields,
} from "../../lowering/compute-binding-decl-lowerer.js";

/**
 * A compute binding declaration (`computeTextureBinding(name, options)`):
 * its factories by name, its
 * options' native members and forms, its required options and refusals.
 */
export const COMPUTE_BINDING_DECL = {
    feature: "compute:binding-decl" as const,
    /** The pinned factory's native function, for a public factory name. */
    factory: (name: string): string | undefined =>
        name.startsWith("_") || !Object.hasOwn(computeBindingFactories, name)
            ? undefined
            : computeBindingFactories[name]!.cpp,
    /** An option's native member and its form, by name. */
    option: (
        name: string,
    ):
        | {
              readonly cpp: string;
              readonly form: "number" | "boolean" | "string";
          }
        | undefined => {
        if (!Object.hasOwn(computeBindingOptionFields, name)) return undefined;
        const field = computeBindingOptionFields[name]!;
        return {
            cpp: field.cpp,
            form:
                field.type === "scalar"
                    ? "number"
                    : field.type === "bool"
                      ? "boolean"
                      : "string",
        };
    },
    /** The options' native members, as `ComputeBindingOptions` declares them. */
    fields: Object.values(computeBindingOptionFields).map(({ cpp }) => cpp),
    required: ["group", "binding"] as const,
    requiredRefusal: (key: string) =>
        `Compute binding options require a present numeric ${key}.`,
    unrepresented: (name: string) =>
        `Unrepresented compute binding option ${name}.`,
    callCpp: (factory: string, label: string, options: string) =>
        `bbl::${factory}(${label}, ${options})`,
};
