import ts from "typescript";
import type { AssetRegistry } from "./asset-registry.js";

/**
 * `setDracoBaseUrl(url)` / `setMeshoptBaseUrl(url)`: the decoder files
 * beside `url` become the packaging pass's inputs. A generation-time
 * effect alone: the call spells nothing natively.
 */
export function configureDecoderBase(
    registry: Pick<
        AssetRegistry,
        "setAssetDecoderConfiguration" | "resolveBundledAsset"
    >,
    name: "setDracoBaseUrl" | "setMeshoptBaseUrl",
    url: string,
    node: ts.Node,
): void {
    const base = url.endsWith("/") ? url : `${url}/`;
    registry.setAssetDecoderConfiguration(
        name === "setMeshoptBaseUrl"
            ? {
                  meshopt: {
                      javascript: registry.resolveBundledAsset(
                          `${base}meshopt_decoder.js`,
                      ),
                  },
              }
            : {
                  draco: {
                      javascript: registry.resolveBundledAsset(
                          `${base}draco_decoder.js`,
                      ),
                      wasm: registry.resolveBundledAsset(
                          `${base}draco_decoder.wasm`,
                      ),
                  },
              },
        node,
    );
}
