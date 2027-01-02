import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { findTintTool } from "../src/tint-tool.js";

/** The pinned `tint` command built beside the checkout at `root`'s bblite-tint, if any. */
export function findPinnedTint(
    root: string,
    cmake: string | undefined,
): string | undefined {
    const tool = findTintTool(root, cmake);
    const command =
        tool &&
        join(dirname(tool), process.platform === "win32" ? "tint.exe" : "tint");
    return command && existsSync(command) ? command : undefined;
}
