import { spawn } from "node:child_process";
import {
    existsSync,
    readFileSync,
    readdirSync,
    rmSync,
    statSync,
    utimesSync,
    writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
    DEVELOPMENT_VCPKG_INSTALL,
    developmentTriplet,
    developmentVcpkgFeatures,
} from "./build-options.js";
import { discoverDevelopmentTools } from "./development-tools.js";
import { artifactDirectory } from "./tooling/artifacts.js";
import { isMainModule, parseFlags } from "./tooling/flags.js";
import { runChecked, runLoggedProcess } from "./tooling/logged-process.js";
import {
    contentFingerprint,
    hashEntries,
    toolIdentity,
} from "./tooling/records.js";

export interface VcpkgManifestInstall {
    installedDirectory: string;
    triplet: string;
    features: readonly string[];
}

const stampName = ".bblite-install-stamp";

/** Installs kept per install name: the current manifest's and the two most recently used others. */
const keptInstalls = 3;

/** What vcpkg reads from this checkout: its manifest, configuration and overlay ports. */
function manifestIdentity(): string {
    return contentFingerprint(
        ["vcpkg.json", "vcpkg-configuration.json", "vcpkg-overlay-ports"].map(
            (name) => resolve("native", name),
        ),
    );
}

/** Short content key for this checkout's vcpkg manifest, configuration and overlay ports. */
export function vcpkgManifestHash(): string {
    return manifestIdentity().slice(0, 12);
}

/**
 * `<installRoot>/<name>-<manifest key>`: checkouts of different manifests
 * (worktrees sharing one install root) each reconcile their own install
 * instead of reinstalling a shared one on every build.
 */
export function vcpkgInstallDirectory(
    installRoot: string,
    name: string,
): string {
    return resolve(installRoot, `${name}-${vcpkgManifestHash()}`);
}

/** The shared install every development tree links against: the full manifest feature set. */
export function developmentVcpkgInstall(): VcpkgManifestInstall {
    return {
        installedDirectory: vcpkgInstallDirectory(
            process.env.BBLITE_VCPKG_INSTALLED_ROOT ??
                artifactDirectory("vcpkg-installed"),
            DEVELOPMENT_VCPKG_INSTALL,
        ),
        triplet: developmentTriplet(),
        features: developmentVcpkgFeatures(
            readFileSync(resolve("native", "vcpkg.json"), "utf8"),
        ),
    };
}

/**
 * Removes the installs of other manifests under the same name beyond the
 * `keptInstalls` most recently used (their stamps' times). The stamp goes
 * first, so an install that cannot be removed whole is reinstalled by its
 * next user rather than trusted.
 */
function pruneManifestInstalls(installedDirectory: string): void {
    const root = dirname(installedDirectory);
    const name = basename(installedDirectory).replace(/-[0-9a-f]{12}$/, "");
    const siblings = readdirSync(root, { withFileTypes: true })
        .filter(
            (entry) =>
                entry.isDirectory() &&
                entry.name.length === name.length + 13 &&
                entry.name.startsWith(`${name}-`) &&
                /^[0-9a-f]{12}$/.test(entry.name.slice(name.length + 1)),
        )
        .map((entry) => {
            const stamp = join(root, entry.name, stampName);
            return {
                path: join(root, entry.name),
                used: existsSync(stamp) ? statSync(stamp).mtimeMs : 0,
            };
        })
        .sort((left, right) => right.used - left.used);
    for (const stale of siblings.slice(keptInstalls)) {
        if (resolve(stale.path) === resolve(installedDirectory)) continue;
        try {
            rmSync(join(stale.path, stampName), { force: true });
            rmSync(stale.path, { recursive: true, force: true });
            console.log(`vcpkg: removed the unused install ${stale.path}`);
        } catch (error) {
            console.warn(
                `vcpkg: could not remove the unused install ${stale.path}: ${error instanceof Error ? error.message : String(error)}`,
            );
        }
    }
}

function vcpkgInstallStamp(
    vcpkgExecutable: string,
    install: VcpkgManifestInstall,
    shippingToolchain?: string,
): string {
    return hashEntries([
        "vcpkg-install v3",
        `triplet ${install.triplet}`,
        `features ${install.features.join(";")}`,
        `vcpkg ${toolIdentity(vcpkgExecutable)}`,
        `manifest ${manifestIdentity()}`,
        ...(shippingToolchain
            ? [`shipping toolchain ${shippingToolchain}`]
            : []),
    ]);
}

function vcpkgInstallArguments(install: VcpkgManifestInstall): string[] {
    return [
        "install",
        `--x-manifest-root=${resolve("native")}`,
        `--x-install-root=${install.installedDirectory}`,
        `--triplet=${install.triplet}`,
        ...install.features.map((feature) => `--x-feature=${feature}`),
    ];
}

function assertShippingReplaceAllowed(
    install: VcpkgManifestInstall,
    shippingToolchain: string | undefined,
): void {
    if (
        shippingToolchain &&
        existsSync(install.installedDirectory) &&
        readdirSync(install.installedDirectory).length
    ) {
        throw new Error(
            `Refusing to replace the shipping install at ${install.installedDirectory}: missing or mismatched install stamp. Move it aside first.`,
        );
    }
}

interface PreparedVcpkgInstall {
    readonly stampPath: string;
    readonly stamp: string;
    readonly needsInstall: boolean;
}

function prepareVcpkgInstall(
    vcpkgExecutable: string,
    install: VcpkgManifestInstall,
    shippingToolchain: string | undefined,
): PreparedVcpkgInstall {
    const stampPath = join(install.installedDirectory, stampName);
    const stamp = vcpkgInstallStamp(
        vcpkgExecutable,
        install,
        shippingToolchain,
    );
    const needsInstall =
        !existsSync(stampPath) ||
        readFileSync(stampPath, "utf8").trim() !== stamp;
    if (needsInstall) {
        assertShippingReplaceAllowed(install, shippingToolchain);
    }
    return { stampPath, stamp, needsInstall };
}

function finalizeVcpkgInstall(
    install: VcpkgManifestInstall,
    prepared: PreparedVcpkgInstall,
    shippingToolchain: string | undefined,
): string {
    if (prepared.needsInstall) {
        writeFileSync(prepared.stampPath, `${prepared.stamp}\n`);
    } else {
        const now = new Date();
        utimesSync(prepared.stampPath, now, now);
    }
    if (!shippingToolchain) pruneManifestInstalls(install.installedDirectory);
    return prepared.stamp;
}

/** Reconcile one manifest install when its features, triplet or tool identity
 * changes (its directory is keyed by the manifest, `vcpkgInstallDirectory`).
 * Complete this before parallel consumer builds. */
export function installVcpkgManifest(
    vcpkgExecutable: string,
    install: VcpkgManifestInstall,
    environment: NodeJS.ProcessEnv,
    shippingToolchain?: string,
): string {
    const prepared = prepareVcpkgInstall(
        vcpkgExecutable,
        install,
        shippingToolchain,
    );
    if (prepared.needsInstall) {
        runChecked(
            vcpkgExecutable,
            vcpkgInstallArguments(install),
            environment,
        );
    }
    return finalizeVcpkgInstall(install, prepared, shippingToolchain);
}

/**
 * Asynchronous twin of `installVcpkgManifest` so callers with multiple
 * independent manifest profiles (such as shipping builds) can reconcile
 * installs in parallel without blocking the event loop.
 */
export async function installVcpkgManifestAsync(
    vcpkgExecutable: string,
    install: VcpkgManifestInstall,
    environment: NodeJS.ProcessEnv,
    shippingToolchain?: string,
    logPath?: string,
): Promise<string> {
    const prepared = prepareVcpkgInstall(
        vcpkgExecutable,
        install,
        shippingToolchain,
    );
    if (prepared.needsInstall) {
        const args = vcpkgInstallArguments(install);
        if (logPath) {
            const exit = await runLoggedProcess(
                vcpkgExecutable,
                args,
                logPath,
                {
                    env: environment,
                },
            );
            if (exit !== 0) {
                throw new Error(
                    `${vcpkgExecutable} exited with status ${exit}; see ${logPath}`,
                );
            }
        } else {
            const exit = await new Promise<number>((done, fail) => {
                const child = spawn(vcpkgExecutable, args, {
                    stdio: "inherit",
                    env: environment,
                    windowsHide: true,
                });
                child.once("error", fail);
                child.once("close", (code) => done(code ?? 1));
            });
            if (exit !== 0) {
                throw new Error(
                    `${vcpkgExecutable} exited with status ${exit}.`,
                );
            }
        }
    }
    return finalizeVcpkgInstall(install, prepared, shippingToolchain);
}

/**
 * The PowerShell builders' way to the same keyed installs:
 * `development` prints the development install directory; `install --name
 * <name> --triplet <triplet> [--features a,b]` reconciles that install and
 * prints its directory as the last line.
 */
function main(): void {
    const parsed = parseFlags(
        process.argv.slice(2),
        { value: ["--name", "--triplet", "--features"], positionals: 1 },
        "vcpkg-install",
    );
    const action = parsed.positionals[0];
    if (action === "development") {
        console.log(developmentVcpkgInstall().installedDirectory);
        return;
    }
    const name = parsed.values.get("--name");
    const triplet = parsed.values.get("--triplet");
    if (action !== "install" || !name || !triplet)
        throw new Error(
            "vcpkg-install: development | install --name <name> --triplet <triplet> [--features a,b]",
        );
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name))
        throw new Error(`vcpkg-install: invalid install name '${name}'.`);
    const vcpkg = discoverDevelopmentTools().vcpkg;
    if (!vcpkg) throw new Error("vcpkg was not found; run npm run doctor.");
    const install: VcpkgManifestInstall = {
        installedDirectory: vcpkgInstallDirectory(
            process.env.BBLITE_VCPKG_INSTALLED_ROOT ??
                artifactDirectory("vcpkg-installed"),
            name,
        ),
        triplet,
        features: (parsed.values.get("--features") ?? "")
            .split(",")
            .filter(Boolean)
            .sort(),
    };
    installVcpkgManifest(vcpkg, install, process.env);
    console.log(install.installedDirectory);
}

if (isMainModule(import.meta.url)) {
    try {
        main();
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
}
