import type { ObjectFacts } from "./types.js";

/**
 * A scene's registration in the registered scenes' light topologies, in
 * registration order (`registeredSceneLightKinds`): its topology once, or
 * none where generation knows none of its lights. Whether it was added.
 */
export function registerSceneTopology(
    registered: Array<ObjectFacts["sceneTopologyState"]>,
    scene: ObjectFacts | undefined,
): boolean {
    const identity = scene?.sceneTopologyState;
    if (identity && registered.includes(identity)) return false;
    registered.push(identity);
    return true;
}
