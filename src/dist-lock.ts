/** Each independent dist consumer owns a lock until it exits. */
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

let lockPath: string | undefined;

function release(): void {
    if (!lockPath) return;
    try {
        unlinkSync(lockPath);
    } catch {
        // Already gone: a concurrent cleaner decided we were dead, or the
        // artifacts directory went away. Neither is worth failing a run over.
    }
    lockPath = undefined;
}

/** Children share their parent's lock; independent processes retain separate ones. */
export function holdDistLock(
    command: string,
    repositoryRoot = process.cwd(),
): void {
    if (process.env.BBLITE_DIST_LOCK_HELD === "1") return;
    if (lockPath) return;
    const artifacts = resolve(repositoryRoot, "artifacts");
    const path = resolve(artifacts, `.dist-locks/${process.pid}.json`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(
        path,
        JSON.stringify({ pid: process.pid, command, started: Date.now() }),
    );
    lockPath = path;
    if (existsSync(resolve(artifacts, ".dist-writer.lock"))) {
        release();
        throw new Error(
            "dist is being rebuilt; wait for the build to finish before starting a command.",
        );
    }
    process.env.BBLITE_DIST_LOCK_HELD = "1";
    process.on("exit", release);
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
        process.on(signal, () => {
            release();
            process.exit(130);
        });
    }
}
