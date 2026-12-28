import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { discoverDevelopmentTools } from "../src/development-tools.js";

/** A path as a CMake script spells it. */
export function cmakePath(filePath: string): string {
    return filePath.replaceAll("\\", "/");
}

/** The output of a CMake script, which has to succeed. */
export function runCmakeScript(scriptPath: string): string {
    const { cmake } = discoverDevelopmentTools();
    assert.ok(cmake, "CMake is required");
    const result = spawnSync(cmake, ["-P", scriptPath], {
        encoding: "utf8",
        windowsHide: true,
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result.stdout;
}
