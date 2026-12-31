/**
 * `scene -- syntax <id|generated|all>`: whether the C++ of a generated
 * program compiles. Each unit generation wrote is checked by the build's own
 * command of it, with its warnings and its precompiled header, up to its
 * object: nothing is generated, linked or run. A unit several programs share
 * is checked once.
 */
import { spawn } from "node:child_process";
import {
    mkdirSync,
    readFileSync,
    renameSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { processAlive } from "./generation-browser.js";
import { runConcurrently } from "./run-concurrently.js";

/** One entry of a build tree's `compile_commands.json`. */
interface CompileCommand {
    readonly directory: string;
    readonly command: string;
    readonly file: string;
}

/** A unit to check: the file it is written in, and the command that checks it. */
export interface SyntaxUnit {
    readonly file: string;
    readonly directory: string;
    readonly command: string;
}

const slashed = (path: string): string =>
    path.replaceAll("\\", "/").toLowerCase();

/** `command`, the compile of a unit into an object, as a check that writes none. */
export function syntaxCommand(command: string): string {
    const objectless = command
        .replace(/ \/F[do]\S+/g, "")
        .replace(/ -o \S+/, "");
    return objectless === command
        ? command
        : objectless.replace(
              / -c(?= )/,
              / \/F[do]/.test(command) ? " /Zs" : " -fsyntax-only",
          );
}

/** The units of `commands` generation wrote: the program's own, in `generated`, and those the build reads from its `cache`. */
export function syntaxUnits(
    commands: readonly CompileCommand[],
    generated: string,
    cache: string,
): SyntaxUnit[] {
    const roots = [generated, join(cache, "sources")].map(
        (root) => `${slashed(resolve(root))}/`,
    );
    return commands
        .filter(({ file }) =>
            roots.some((root) => slashed(resolve(file)).startsWith(root)),
        )
        .map(({ file, directory, command }) => ({
            file,
            directory,
            command: syntaxCommand(command),
        }));
}

/** The compile commands of the configured `buildDirectory`. */
export const compileCommands = (
    buildDirectory: string,
): readonly CompileCommand[] =>
    JSON.parse(
        readFileSync(join(buildDirectory, "compile_commands.json"), "utf8"),
    ) as readonly CompileCommand[];

/** The targets making the shared precompiled headers `units` read (`bblite_shared_pch`): a large program has one of its own. */
export function precompiledHeaderTargets(
    units: readonly { readonly command: string }[],
): string[] {
    const targets = new Set<string>();
    for (const { command } of units)
        for (const [, name] of command.matchAll(
            /-include-pch .*?CMakeFiles[\\/](\w+)\.dir[\\/]/g,
        ))
            targets.add(`${name}_stamp`);
    return [...targets].sort();
}

/**
 * `count` build trees no other command that runs uses, the first ones free
 * of `named(0)`, `named(1)`, …; `release` gives them back.
 */
export function claimBuildTrees(
    count: number,
    named: (index: number) => string,
): { readonly trees: string[]; readonly release: () => void } {
    const trees: string[] = [];
    const lockOf = (tree: string): string => `${tree}.lock`;
    const claim = (tree: string): boolean => {
        mkdirSync(dirname(tree), { recursive: true });
        try {
            writeFileSync(lockOf(tree), String(process.pid), { flag: "wx" });
            return true;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
            return false;
        }
    };
    /** Removes the lock of a command that ended without giving its tree back; one command alone can rename it. */
    const abandoned = (tree: string): boolean => {
        const taken = `${lockOf(tree)}-${process.pid}`;
        try {
            const owner = Number(readFileSync(lockOf(tree), "utf8"));
            // One just made may not say its owner yet.
            if (owner === 0 || processAlive(owner)) return false;
            renameSync(lockOf(tree), taken);
        } catch {
            return false;
        }
        rmSync(taken, { force: true });
        return true;
    };
    for (let index = 0; trees.length < count; index++) {
        const tree = named(index);
        if (claim(tree) || (abandoned(tree) && claim(tree))) trees.push(tree);
    }
    return {
        trees,
        release: () => {
            for (const tree of trees) rmSync(lockOf(tree), { force: true });
        },
    };
}

/** What the compiler says of one unit; empty for one it accepts. */
function diagnostics(
    { command, directory }: SyntaxUnit,
    environment: NodeJS.ProcessEnv,
): Promise<string> {
    return new Promise((done, reject) => {
        const child = spawn(command, {
            cwd: directory,
            env: environment,
            shell: true,
            windowsHide: true,
        });
        const output: string[] = [];
        for (const stream of [child.stdout, child.stderr])
            stream.on("data", (chunk: Buffer) => output.push(chunk.toString()));
        child.on("error", reject);
        child.on("close", (status) =>
            done(
                status === 0
                    ? ""
                    : output.join("").trim() ||
                          `The compiler exited with status ${status}.`,
            ),
        );
    });
}

/** The checks of one run over several trees, which share the units already checked. */
export class SyntaxCheck {
    private readonly checked = new Set<string>();

    public constructor(private readonly environment: NodeJS.ProcessEnv) {}

    /** How many units were checked. */
    public get units(): number {
        return this.checked.size;
    }

    /** Checks the units of the program in `generated`, configured in `buildDirectory`, `jobs` at once. */
    public async run(
        generated: string,
        buildDirectory: string,
        jobs: number,
    ): Promise<void> {
        // The place of a build tree says nothing of what its units are.
        const place = new RegExp(
            slashed(resolve(buildDirectory)).replace(/[.+()[\]]/g, "\\$&"),
            "g",
        );
        const units = syntaxUnits(
            compileCommands(buildDirectory),
            generated,
            "artifacts/native-cache",
        ).filter(({ command }) => {
            const key = slashed(command).replace(place, "");
            if (this.checked.has(key)) return false;
            this.checked.add(key);
            return true;
        });
        await runConcurrently(
            units,
            jobs,
            ({ file }) => file,
            async (unit) => {
                const said = await diagnostics(unit, this.environment);
                if (said) throw new Error(`\n${said}`);
            },
        );
    }
}
