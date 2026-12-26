import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import HavokPhysics, { type HavokPhysicsWithBindings } from "@babylonjs/havok";

/** The pinned Havok module, its binary read from the installed package. */
export function loadPinnedHavok(): Promise<HavokPhysicsWithBindings> {
    return HavokPhysics({
        wasmBinary: new Uint8Array(
            readFileSync(
                createRequire(import.meta.url).resolve(
                    "@babylonjs/havok/lib/esm/HavokPhysics.wasm",
                ),
            ),
        ).buffer,
    });
}
