import type ts from "typescript";
import type { HandleKind } from "./data-types/model.js";
import type { PropertyContext } from "./properties.js";
import { valueForKind, type Value } from "./types.js";
import { PHYSICS_PRIVATE } from "../engine-operations.js";

function handle(kind: HandleKind, cpp: string, owner: Value): Value {
    return valueForKind(kind, {
        cpp,
        dataType: { kind: "handle", handle: kind },
        ...(owner.engineCpp ? { engineCpp: owner.engineCpp } : {}),
    });
}

/** A physics body's `node`, the scene node it drives; both pipelines read it. */
export function physicsBodyNodeCpp(body: string): string {
    return `bbl::upstream::physics_body_node(${body})`;
}

/** Private Lite records remain typed transports across the solver boundary. */
export function readPhysicsProperty(
    context: PropertyContext,
    owner: Value,
    expression: ts.PropertyAccessExpression,
): Value | undefined {
    const property = expression.name.text;
    if (owner.kind === "physics-body") {
        if (property === "_world")
            return handle(
                "physics-world",
                PHYSICS_PRIVATE.bodyWorld(owner.cpp),
                owner,
            );
        if (property === "_hkBody")
            return handle(
                "physics-native-body",
                PHYSICS_PRIVATE.nativeBody(owner.cpp),
                owner,
            );
        if (property === "node")
            return {
                ...handle("scene-node", physicsBodyNodeCpp(owner.cpp), owner),
                engineCpp:
                    owner.engineCpp ??
                    `(*bbl::upstream::physics_world_state(${PHYSICS_PRIVATE.bodyWorld(owner.cpp)}).engine)`,
            };
    }
    if (owner.kind === "physics-world") {
        if (property === "_bodies")
            return handle("physics-body-list", owner.cpp, owner);
        if (property === "_hknp")
            return handle("physics-module", owner.cpp, owner);
        if (property === "_thin") {
            context.reachFeature("physics:thin-instances", expression);
            return {
                kind: "data",
                cpp: `([&]() -> bbl::js::Nullable<bbl::upstream::PhysicsWorldHandle> { const auto world = ${owner.cpp}; if (${PHYSICS_PRIVATE.thinEnabled("world")}) return world; return std::nullopt; }())`,
                dataType: {
                    kind: "optional",
                    undefinedOnly: true,
                    inner: { kind: "handle", handle: "physics-thin-context" },
                },
                ...(owner.engineCpp ? { engineCpp: owner.engineCpp } : {}),
            };
        }
    }
    if (owner.kind === "physics-module" && property === "ActivationState") {
        // Havok's external enum is part of this platform transport's ABI.
        return {
            kind: "record",
            cpp: "",
            recordProperties: Object.fromEntries(
                Object.entries(PHYSICS_PRIVATE.activationStates).map(
                    ([name, state]) => [
                        name,
                        {
                            kind: "number",
                            cpp: `${state}.0`,
                            staticNumber: state,
                        },
                    ],
                ),
            ),
        };
    }
    if (owner.kind === "physics-body-list" && property === "length")
        return {
            kind: "number",
            cpp: PHYSICS_PRIVATE.bodyCount(owner.cpp),
        };
    if (owner.kind === "scene-node" && property === "name") {
        const engine = context.requireEngine(owner, expression);
        return {
            kind: "string",
            dataType: { kind: "string" },
            cpp: `std::visit([&](const auto& node) -> std::string { using T = std::decay_t<decltype(node)>; if constexpr (std::is_same_v<T, bbl::MeshHandle>) return ${engine}.meshes.at(node.value).scene_node_name; else if constexpr (std::is_same_v<T, bbl::TransformNodeHandle>) return ${engine}.transform_nodes.at(node.value).name; else return ${engine}.transform_nodes.at(${engine}.assets.at(node.value).root_node.value).name; }, ${owner.cpp})`,
        };
    }
}
