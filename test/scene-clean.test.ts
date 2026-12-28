import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
    strayDistDirectories,
    supersededVcpkgInstalls,
} from "../src/scene-clean.js";

test("strayDistDirectories finds stray dist-* directories while skipping dist, links and the active script tree", (t) => {
    const root = mkdtempSync(join(tmpdir(), "bblite-stray-dist-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const kept = join(root, "dist");
    const staleA = join(root, "dist-old");
    const staleB = join(root, "dist-running");
    const target = join(root, "link-target");
    for (const directory of [kept, staleA, staleB, target]) {
        mkdirSync(directory, { recursive: true });
    }
    symlinkSync(
        target,
        join(root, "dist-linked"),
        process.platform === "win32" ? "junction" : "dir",
    );
    const activeScript = join(staleB, "src", "scene-command.js");
    assert.deepEqual(strayDistDirectories(root, activeScript), [
        resolve(staleA),
    ]);
});

test("supersededVcpkgInstalls selects only non-link hashed installs whose hash differs from active", (t) => {
    const root = mkdtempSync(join(tmpdir(), "bblite-vcpkg-clean-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const activeHash = "fedcba987654";
    const active = join(root, `dev-${activeHash}`);
    const staleA = join(root, "dev-0123456789ab");
    const staleB = join(root, "release-abcdef012345");
    const nonHashed = join(root, "manual-install");
    const target = join(root, "external-target");
    for (const directory of [active, staleA, staleB, nonHashed, target]) {
        mkdirSync(directory, { recursive: true });
    }
    symlinkSync(
        target,
        join(root, "dev-999999999999"),
        process.platform === "win32" ? "junction" : "dir",
    );
    assert.deepEqual(supersededVcpkgInstalls(root, activeHash), [
        resolve(staleA),
        resolve(staleB),
    ]);
});
