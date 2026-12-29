/**
 * The strict argument parser every scene subcommand and standalone
 * entry point shares, and the way those entry points run.
 *
 * Strict because a lenient parser costs afternoons: a mistyped flag that
 * is silently dropped runs the tool with defaults and produces a
 * plausible answer to a question nobody asked. An unknown argument is an
 * error that names the valid set.
 */
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { AdHocSceneOptions } from "../scene-registry.js";

export interface FlagSpec {
    /** Flags that take a value, e.g. `--backend dawn`. */
    value?: readonly string[];
    /** Flags that take a value and may repeat, e.g. `--module a --module b`. */
    multiple?: readonly string[];
    /** Flags that stand alone, e.g. `--recapture`. */
    boolean?: readonly string[];
    /** Alternate spellings, alias -> canonical flag. */
    alias?: Readonly<Record<string, string>>;
    /** How many bare (non `--`) arguments are accepted. Default none. */
    positionals?: number;
}

/** Where an ad-hoc page or entry's root-relative URLs resolve. */
export const AD_HOC_SOURCE_FLAGS = ["--site-root", "--public-dir"] as const;

/** The ad-hoc source options a command line spells. */
export function adHocSceneOptionsFrom({
    values,
}: Pick<ParsedFlags, "values">): AdHocSceneOptions {
    const siteRoot = values.get("--site-root");
    const publicDir = values.get("--public-dir");
    return {
        ...(siteRoot !== undefined ? { siteRoot } : {}),
        ...(publicDir !== undefined ? { publicDir } : {}),
    };
}

/**
 * The flags every measuring command shares, spelled once: the backend,
 * the pose, the validation layer and an ad-hoc source's roots. The native
 * executable is chosen by `BBLITE_NATIVE_EXE`, never a flag, so every
 * command honours it alike.
 */
export const MEASURE_FLAGS = {
    value: ["--backend", "--seek", ...AD_HOC_SOURCE_FLAGS],
    boolean: ["--gpu-debug"],
} as const;

export interface ParsedFlags {
    values: Map<string, string>;
    multiValues: Map<string, string[]>;
    flags: Set<string>;
    positionals: string[];
}

function isDeclaredAlias(
    spec: FlagSpec | undefined,
    argument: string,
): boolean {
    return spec?.alias !== undefined && Object.hasOwn(spec.alias, argument);
}

/**
 * Whether `--help` or `-h` appears anywhere in `args` outside a value
 * flag's own value slot, so `cmd <target> --help` and `cmd --help` behave
 * identically without misreading `--term -h` as a help request.
 */
export function hasHelpFlag(args: readonly string[], spec?: FlagSpec): boolean {
    for (let index = 0; index < args.length; index += 1) {
        const argument = args[index];
        if (argument === undefined || argument === "") continue;
        if (argument === "--help" || argument === "-h") return true;
        if (spec !== undefined) {
            const name = isDeclaredAlias(spec, argument)
                ? spec.alias![argument]!
                : argument;
            if (spec.value?.includes(name) || spec.multiple?.includes(name)) {
                index += 1;
            }
        }
    }
    return false;
}

/** The union of `specs`, each flag at its first-seen place. */
function mergeFlagSpecs(specs: readonly FlagSpec[]): FlagSpec {
    const value: string[] = [];
    const multiple: string[] = [];
    const boolean: string[] = [];
    const alias: Record<string, string> = {};
    let positionals: number | undefined;
    for (const spec of specs) {
        for (const name of spec.value ?? []) {
            if (!value.includes(name)) value.push(name);
        }
        for (const name of spec.multiple ?? []) {
            if (!multiple.includes(name)) multiple.push(name);
        }
        for (const name of spec.boolean ?? []) {
            if (!boolean.includes(name)) boolean.push(name);
        }
        if (spec.alias !== undefined) {
            Object.assign(alias, spec.alias);
        }
        if (spec.positionals !== undefined) {
            positionals = Math.max(positionals ?? 0, spec.positionals);
        }
    }
    return {
        ...(value.length > 0 ? { value } : {}),
        ...(multiple.length > 0 ? { multiple } : {}),
        ...(boolean.length > 0 ? { boolean } : {}),
        ...(Object.keys(alias).length > 0 ? { alias } : {}),
        ...(positionals !== undefined ? { positionals } : {}),
    };
}

/** One mode of a multi-mode command. */
export interface CommandMode {
    name: string;
    /** The flag that selects the mode; the one mode without it is the default. */
    trigger?: string;
    /** Everything the mode accepts, its trigger included. */
    flags: FlagSpec;
    summary: string;
}

/** The flags a multi-mode command parses: every mode's own. */
export function modeFlags(modes: readonly CommandMode[]): FlagSpec {
    return mergeFlagSpecs(modes.map((mode) => mode.flags));
}

/**
 * The trigger of the mode an invocation selects from its command's table,
 * undefined for the default mode. Two triggers, or a flag the selected mode
 * does not list, refuse: the run would answer another question than the one
 * asked.
 */
export function selectMode<Trigger extends string>(
    command: string,
    parsed: ParsedFlags,
    modes: readonly (CommandMode & { trigger?: Trigger })[],
): Trigger | undefined {
    const present = (flag: string): boolean =>
        parsed.flags.has(flag) || parsed.values.has(flag);
    const selected = modes.filter(
        ({ trigger }) => trigger !== undefined && present(trigger),
    );
    if (selected.length > 1)
        throw new Error(
            `${command}: ${selected.map(({ trigger }) => trigger).join(" and ")} are separate modes; run them separately.`,
        );
    const mode =
        selected[0] ?? modes.find(({ trigger }) => trigger === undefined);
    if (mode === undefined)
        throw new Error(`${command}: its mode table has no default mode.`);
    const [outside] = flagsOutsideSpec(parsed, mode.flags);
    if (outside === undefined) return mode.trigger;
    if (mode.trigger !== undefined)
        throw new Error(
            `${command}: ${mode.trigger} does not compose with ${outside}.`,
        );
    const owners = modes.filter(({ flags }) =>
        [flags.value, flags.multiple, flags.boolean].some((names) =>
            names?.includes(outside),
        ),
    );
    throw new Error(
        `${command}: ${outside} requires ${owners.map(({ trigger }) => trigger).join(" or ")}.`,
    );
}

/** Flags present in `parsed` that `spec` does not list. */
function flagsOutsideSpec(parsed: ParsedFlags, spec: FlagSpec): string[] {
    const disallowed: string[] = [];
    for (const name of parsed.values.keys()) {
        if (!spec.value?.includes(name)) disallowed.push(name);
    }
    for (const name of parsed.multiValues.keys()) {
        if (!spec.multiple?.includes(name)) disallowed.push(name);
    }
    for (const name of parsed.flags) {
        if (!spec.boolean?.includes(name)) disallowed.push(name);
    }
    return disallowed;
}

export function parseFlags(
    rest: readonly string[],
    spec: FlagSpec,
    command: string,
): ParsedFlags {
    const parsed: ParsedFlags = {
        values: new Map(),
        multiValues: new Map(),
        flags: new Set(),
        positionals: [],
    };
    const known = [
        ...(spec.value ?? []),
        ...(spec.multiple ?? []),
        ...(spec.boolean ?? []),
        ...Object.keys(spec.alias ?? {}),
    ];
    for (let index = 0; index < rest.length; index += 1) {
        const argument = rest[index];
        if (argument === undefined || argument === "") continue;
        if (!argument.startsWith("--") && !isDeclaredAlias(spec, argument)) {
            if (parsed.positionals.length >= (spec.positionals ?? 0)) {
                throw new Error(
                    `Unexpected ${command} argument '${argument}'.`,
                );
            }
            parsed.positionals.push(argument);
            continue;
        }
        const name = isDeclaredAlias(spec, argument)
            ? spec.alias![argument]!
            : argument;
        if (spec.value?.includes(name)) {
            const value = rest[index + 1];
            if (value === undefined) {
                throw new Error(`${command}: ${argument} requires a value.`);
            }
            index += 1;
            parsed.values.set(name, value);
            continue;
        }
        if (spec.multiple?.includes(name)) {
            const value = rest[index + 1];
            if (value === undefined) {
                throw new Error(`${command}: ${argument} requires a value.`);
            }
            index += 1;
            const list = parsed.multiValues.get(name);
            if (list !== undefined) list.push(value);
            else parsed.multiValues.set(name, [value]);
            continue;
        }
        if (spec.boolean?.includes(name)) {
            parsed.flags.add(name);
            continue;
        }
        throw new Error(
            known.length > 0
                ? `Unknown ${command} argument '${argument}'. Valid flags: ${known.join(", ")}.`
                : `Unknown ${command} argument '${argument}'; ${command} takes no flags.`,
        );
    }
    return parsed;
}

/** A numeric flag value, rejected loudly when it does not parse. */
export function flagNumber(
    parsed: ParsedFlags,
    name: string,
    command: string,
): number | undefined {
    const value = parsed.values.get(name);
    if (value === undefined) return undefined;
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) {
        throw new Error(
            `${command}: ${name} must be a number (got '${value}').`,
        );
    }
    return numeric;
}

/** A `--background r,g,b` value: three 0-255 integers, rejected loudly. */
export function parseRgbTriple(
    value: string,
    flag: string,
    command: string,
): [number, number, number] {
    const parts = value.split(",").map((part) => Number(part.trim()));
    if (
        parts.length !== 3 ||
        parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
    ) {
        throw new Error(
            `${command}: ${flag} must be three 0-255 integers 'r,g,b' (got '${value}').`,
        );
    }
    return [parts[0]!, parts[1]!, parts[2]!];
}

function aliasesFor(spec: FlagSpec, canonical: string): string[] {
    return Object.entries(spec.alias ?? {})
        .filter(([, target]) => target === canonical)
        .map(([alias]) => alias);
}

/**
 * The usage line a flag spec implies, so the help text and the parser
 * cannot disagree about which options a command takes.
 */
export function usageFromSpec(spec: FlagSpec): string {
    const parts: string[] = [];
    for (const name of spec.value ?? []) {
        parts.push(`[${[name, ...aliasesFor(spec, name)].join("|")} <value>]`);
    }
    for (const name of spec.multiple ?? []) {
        parts.push(
            `[${[name, ...aliasesFor(spec, name)].join("|")} <value>...]`,
        );
    }
    for (const name of spec.boolean ?? []) {
        parts.push(`[${[name, ...aliasesFor(spec, name)].join("|")}]`);
    }
    return parts.join(" ");
}

/**
 * Whether `moduleUrl` is the script Node was asked to run, so a module
 * that is both a library and an entry point runs its `main` only when
 * invoked directly. Compares file URLs, which normalises the Windows
 * backslash path `process.argv[1]` carries.
 */
export function isMainModule(moduleUrl: string): boolean {
    const entry = process.argv[1];
    return (
        entry !== undefined && pathToFileURL(resolve(entry)).href === moduleUrl
    );
}

/**
 * Runs an entry point when Node was asked to run its module: `main` takes
 * the command line, and an error it throws is printed as its message and
 * exits 1.
 */
export function runMain(
    moduleUrl: string,
    main: (args: readonly string[]) => void | Promise<void>,
): void {
    if (!isMainModule(moduleUrl)) return;
    Promise.resolve(process.argv.slice(2))
        .then(main)
        .catch((error: unknown) => {
            console.error(
                error instanceof Error ? error.message : String(error),
            );
            process.exitCode = 1;
        });
}

/** An entry point with one flag table, which its help and its parser share. */
export interface CliSpec {
    /** What its errors call it; the npm script it is, unless `invocation` says otherwise. */
    name: string;
    /** How it is typed. Default `npm run <name> --`. */
    invocation?: string;
    /** Its bare arguments, when `flags.positionals` takes some. */
    argument?: string;
    flags: FlagSpec;
    summary: string;
    /** What the flags alone do not say, one line each. */
    notes?: readonly string[];
}

function cliUsage(spec: CliSpec): string {
    const usage = [
        spec.invocation ?? `npm run ${spec.name} --`,
        spec.argument,
        usageFromSpec(spec.flags),
    ].filter((part) => part !== undefined && part !== "");
    return [
        `Usage: ${usage.join(" ")}`,
        `    ${spec.summary}`,
        ...(spec.notes ?? []).map((note) => `    ${note}`),
    ].join("\n");
}

/** `runMain` over `spec`: `--help` prints its usage, anything else is parsed strictly. */
export function runCli(
    moduleUrl: string,
    spec: CliSpec,
    main: (parsed: ParsedFlags) => void | Promise<void>,
): void {
    runMain(moduleUrl, (args) => {
        if (hasHelpFlag(args, spec.flags)) {
            console.log(cliUsage(spec));
            return;
        }
        return main(parseFlags(args, spec.flags, spec.name));
    });
}
