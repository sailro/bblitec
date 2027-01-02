import ts from "typescript";
import { sharedUpstreamStore } from "./upstream-source.js";
import { importPinnedModule } from "./pinned-shader-composer.js";
import { createRecordingDevice } from "./recording-device.js";
import { unwrapExpression } from "./lowering/context.js";

/**
 * Which lights a shadow-receiving mesh samples, and with which filter.
 *
 * The pin's own `ShadowLightSlot` (`shader/fragments/shadow-fragment-core.ts`)
 * is shared by both receiver families: `createStdShadowFragment` and
 * `createPbrShadowFragment` are thin wrappers around one core that names every
 * varying and binding after the light's index in `scene.lights` and picks each
 * binding's TYPE from that light's own filter. So the slot list belongs to the
 * shadow family rather than to either material family, and both compositions
 * read it from here.
 */
export interface ShadowLightSlot {
    lightIndex: number;
    shadowType: "esm" | "pcf" | "csm";
    receiverPlaneBias?: boolean;
    /** Pinned stub generator carrying `_receiverAlgorithm` when
     *  `enablePcfReceiverPlaneBias` is active on this slot. */
    gen?: { _shadowType: string; _receiverAlgorithm?: unknown };
}

/**
 * Which receiver fragment a generator family's slots compose, read off the
 * pinned factory rather than mapped here.
 *
 * Every pinned generator states its own filter as a literal on the object it
 * returns (`_shadowType: "pcf"`), and `pbr-renderable.ts` builds its slot list
 * by reading exactly that field — so the string is the pin's, and a family
 * whose factory renamed or re-valued it fails here instead of composing a
 * neighbour's fragment. The map this takes is factory identity, which is the
 * one fact the manifest genuinely owns.
 */
const shadowGeneratorModules: Readonly<Record<string, string>> = {
    "pcf-spot": "src/shadow/pcf-spotlight-shadow-generator.ts",
    // Its own factory, and its own `_shadowType` literal to read: the two
    // PCF generators agree on that string, and this map exists so the
    // agreement is the PIN's rather than an assumption here.
    "pcf-directional": "src/shadow/pcf-directional-shadow-generator.ts",
    // The cascaded generator, whose `_shadowType: "csm" as const` is what
    // sends `createStdShadowFragment`/`createPbrShadowFragment` down their
    // cascaded arm instead of the shared ESM/PCF core.
    "csm-directional": "src/shadow/csm-directional-shadow-generator.ts",
    "esm-directional": "src/shadow/esm-directional-shadow-generator.ts",
};

/** One answer per family; the pin cannot move under a generation. */
const filtersByKind = new Map<string, ShadowLightSlot["shadowType"]>();

export function pinnedShadowFilter(
    kind: string,
): ShadowLightSlot["shadowType"] {
    const memoised = filtersByKind.get(kind);
    if (memoised) return memoised;
    const modulePath = shadowGeneratorModules[kind];
    if (modulePath === undefined) {
        throw new Error(
            `No pinned shadow generator module is named for '${kind}'.`,
        );
    }
    const file = sharedUpstreamStore().getSourceFile(modulePath);
    let filter: string | undefined;
    const visit = (node: ts.Node): void => {
        if (filter !== undefined) return;
        if (
            ts.isPropertyAssignment(node) &&
            ts.isIdentifier(node.name) &&
            node.name.text === "_shadowType"
        ) {
            // The three factories do not spell it identically: two write a
            // bare literal and the directional PCF writes `"pcf" as const`.
            // The assertion is a type-level narrowing with no value in it,
            // so it is unwrapped rather than being a second shape to accept.
            const value = unwrapExpression(node.initializer);
            if (ts.isStringLiteral(value)) filter = value.text;
            return;
        }
        ts.forEachChild(node, visit);
    };
    visit(file);
    if (filter !== "esm" && filter !== "pcf" && filter !== "csm") {
        throw new Error(
            `${modulePath} states no '_shadowType' this port composes for; ` +
                `read '${filter ?? "nothing"}'.`,
        );
    }
    filtersByKind.set(kind, filter);
    return filter;
}

/**
 * Reach the cascaded receiver factories the way the pin reaches them.
 *
 * `createStdShadowFragment` and `createPbrShadowFragment` send a `"csm"`
 * slot to `getCsmStdReceiverFactory()!` / `getCsmPbrReceiverFactory()!`,
 * and the registry those read is populated by one call:
 * `createCsmDirectionalShadowGenerator` sets both factories before it
 * touches the device, so that the cascade WGSL only enters a bundle whose
 * scene created a generator. That factory call IS the opt-in trigger, so
 * this executes it rather than importing the two fragment modules and
 * registering them here — a second detector would decide reachability
 * differently from the pin's own.
 *
 * Nothing is read off the device it is handed: what generation wants from
 * this call is the registration side effect alone. The map's extent, its
 * layer count and its format are the record's and the emitted constants',
 * and the receiver block is written by `_writeCsmUbo`, whose float order
 * generation asserts.
 */
let csmReceiverFactories: Promise<void> | undefined;

export function reachCsmReceiverFactories(
    slots: readonly ShadowLightSlot[],
): Promise<void> {
    if (!slots.some((slot) => slot.shadowType === "csm")) {
        return Promise.resolve();
    }
    csmReceiverFactories ??= (async () => {
        const module = await importPinnedModule<{
            createCsmDirectionalShadowGenerator: (
                engine: unknown,
                light: unknown,
                cfg: Record<string, never>,
            ) => unknown;
        }>("shadow/csm-directional-shadow-generator.js");
        const { device } = createRecordingDevice({
            producer: "csm-receiver-registration",
            device: ["createTexture", "createSampler", "createBuffer"],
            queue: ["writeBuffer"],
        });
        module.createCsmDirectionalShadowGenerator(
            { _device: device },
            // The factory stores the light and reads nothing off it.
            { direction: { x: 0, y: -1, z: 0 }, worldMatrixVersion: 0 },
            {},
        );
    })();
    return csmReceiverFactories;
}

let pcfReceiverPlaneAlgorithmPromise: Promise<unknown> | undefined;

/**
 * Reach `enablePcfReceiverPlaneBias` on the pinned shadow receiver seams and
 * attach the pinned generator stubs onto slots that opted in.
 *
 * Calling `enablePcfReceiverPlaneBias` installs global receiver seams on
 * `shadow-fragment-builder` / `std-shadow-fragment` / `pbr-renderable` whose
 * key helper reads `slot.gen._receiverAlgorithm` unconditionally, so every slot
 * receives a stub `gen` object once any slot opts in.
 */
export async function reachPcfReceiverPlaneBias(
    slots: readonly ShadowLightSlot[],
): Promise<readonly ShadowLightSlot[]> {
    const needsBias = slots.some((slot) => slot.receiverPlaneBias === true);
    if (!needsBias && !pcfReceiverPlaneAlgorithmPromise) {
        return slots;
    }
    if (needsBias) {
        pcfReceiverPlaneAlgorithmPromise ??= (async () => {
            const mod = await importPinnedModule<{
                enablePcfReceiverPlaneBias: (
                    generator: Record<string, unknown>,
                ) => void;
            }>("shadow/pcf-receiver-plane-bias.js");
            const stub: Record<string, unknown> = { _shadowType: "pcf" };
            mod.enablePcfReceiverPlaneBias(stub);
            return stub._receiverAlgorithm;
        })();
    }
    const algorithm = pcfReceiverPlaneAlgorithmPromise
        ? await pcfReceiverPlaneAlgorithmPromise
        : undefined;
    return slots.map((slot) => ({
        ...slot,
        gen: {
            _shadowType: slot.shadowType,
            ...(slot.receiverPlaneBias && algorithm !== undefined
                ? { _receiverAlgorithm: algorithm }
                : {}),
        },
    }));
}

/**
 * The filter of each scene light slot, packed as one number: the key that
 * joins a composed receiver variant to the draw whose lights it samples.
 * 0 is a slot with no shadow. Native code packs the same number from
 * `shadowFilterSignatureCpp`'s constants.
 */
const shadowFilterSlotBits = 3;
const shadowFilterSlots = 10;
const shadowFilterCodes = {
    esm: 1,
    pcf: 2,
    csm: 3,
    pcf_receiver_plane: 4,
} as const;

export function shadowFilterSignature(
    slots: readonly ShadowLightSlot[],
): number {
    let signature = 0;
    for (const slot of slots) {
        if (slot.lightIndex < 0 || slot.lightIndex >= shadowFilterSlots) {
            throw new Error(
                `Shadow light slot ${slot.lightIndex} exceeds the ${shadowFilterSlots}-slot filter signature width.`,
            );
        }
        const code =
            shadowFilterCodes[
                slot.shadowType === "pcf" && slot.receiverPlaneBias
                    ? "pcf_receiver_plane"
                    : slot.shadowType
            ];
        signature |= code << (slot.lightIndex * shadowFilterSlotBits);
    }
    return signature >>> 0;
}

/** The packing above for the native draw, and whether variants key on it. */
export function shadowFilterSignatureCpp(keyed: boolean): string {
    return [
        "// How a receiver variant's `shadow_filter` packs the filter of each scene",
        "// light slot (src/pinned-shadow-slots.ts shadowFilterSignature).",
        `inline constexpr bool pbr_shadow_filter_keyed = ${keyed};`,
        `inline constexpr std::size_t shadow_filter_slots = ${shadowFilterSlots};`,
        `inline constexpr std::size_t shadow_filter_slot_bits = ${shadowFilterSlotBits};`,
        ...Object.entries(shadowFilterCodes).map(
            ([name, code]) =>
                `inline constexpr std::uint32_t shadow_filter_code_${name} = ${code}u;`,
        ),
    ].join("\n");
}
