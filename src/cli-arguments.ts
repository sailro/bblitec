import { hasHelpFlag, type FlagSpec } from "./tooling/flags.js";

interface SharedCliOptions {
    width?: number;
    height?: number;
    siteUrl?: string;
    environment: Record<string, string>;
}

interface EntryCliOptions extends SharedCliOptions {
    scene?: undefined;
    input: string;
    /** The generated tree's directory. */
    output: string;
    title?: string;
    search?: string;
    initialSearch?: string;
    publicDir?: string;
    mirrorPublicDir: boolean;
    incremental: boolean;
    publicUrl?: string;
    siteRoot?: string;
    /** An HTML page's site public directory, when not `publicDir`. */
    sitePublicDir?: string;
    /** The module an HTML page's module script loads in place of its URL. */
    pageEntry?: string;
    idDiagnostics: boolean;
    /** The bundler conditions the run builds under (`compiler-node-flags.ts`). */
    conditions: string[];
}

interface SceneCliOptions extends SharedCliOptions {
    /** A registered scene id (`--scene <id>`), whose entry and options come from `scene-registry.ts`. */
    scene: string;
    /** Optional output directory override; defaults to the registry entry's `output`. */
    output?: string;
}

/**
 * The compiler command line. Parsing it loads nothing of the compiler, so
 * `bblitec` reads the conditions a run builds under before starting it.
 */
export type CliOptions = EntryCliOptions | SceneCliOptions;

/**
 * Every option `parseArguments` accepts, with its value placeholder. The
 * usage text is generated from this table, and a test holds the table and
 * the parser's cases to the same set, so neither can grow alone.
 */
const OPTION_FLAGS: ReadonlyArray<{ flag: string; value?: string }> = [
    { flag: "--title", value: "<text>" },
    { flag: "--width", value: "<pixels>" },
    { flag: "--height", value: "<pixels>" },
    { flag: "--search", value: "<query>" },
    { flag: "--initial-search", value: "<query>" },
    { flag: "--public-dir", value: "<directory>" },
    { flag: "--mirror-public-dir" },
    { flag: "--incremental" },
    { flag: "--public-url", value: "<url>" },
    { flag: "--site-url", value: "<url>" },
    { flag: "--env", value: "<NAME=value>" },
    { flag: "--site-root", value: "<directory>" },
    { flag: "--site-public-dir", value: "<directory>" },
    { flag: "--page-entry", value: "<module.ts>" },
    { flag: "--id-diagnostics" },
    { flag: "--condition", value: "<name>" },
];

const CLI_HELP_SPEC: FlagSpec = {
    value: [
        "--out",
        "--scene",
        ...OPTION_FLAGS.filter((option) => option.value !== undefined).map(
            (option) => option.flag,
        ),
    ],
    boolean: OPTION_FLAGS.filter((option) => option.value === undefined).map(
        (option) => option.flag,
    ),
};

function usageText(): string {
    const spell = (option: { flag: string; value?: string }): string =>
        option.value === undefined
            ? option.flag
            : `${option.flag} ${option.value}`;
    return (
        "Usage: bblitec (<entry.ts | page.html> --out <directory> | --scene <id> [--out <directory>]) " +
        OPTION_FLAGS.map((option) => `[${spell(option)}]`).join(" ")
    );
}

function usage(): never {
    console.error(usageText());
    process.exit(2);
}

function parsePositiveInteger(value: string | undefined, flag: string): number {
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new Error(`${flag} expects a positive integer.`);
    }
    return parsed;
}

export function parseArguments(arguments_: readonly string[]): CliOptions {
    if (hasHelpFlag(arguments_, CLI_HELP_SPEC)) {
        console.log(usageText());
        process.exit(0);
    }
    if (arguments_.length === 0) {
        usage();
    }

    let input: string | undefined;
    let index = 0;
    if (arguments_[0] && !arguments_[0].startsWith("--")) {
        input = arguments_[0];
        index = 1;
    }

    let scene: string | undefined;
    let output: string | undefined;
    let title: string | undefined;
    let width: number | undefined;
    let height: number | undefined;
    let search: string | undefined;
    let initialSearch: string | undefined;
    let publicDir: string | undefined;
    let mirrorPublicDir = false;
    let incremental = false;
    let publicUrl: string | undefined;
    let siteUrl: string | undefined;
    const environment = new Map<string, string>();
    let siteRoot: string | undefined;
    let sitePublicDir: string | undefined;
    let pageEntry: string | undefined;
    let idDiagnostics = false;
    const conditions: string[] = [];

    for (; index < arguments_.length; index += 1) {
        const flag = arguments_[index];
        const value = arguments_[index + 1];
        switch (flag) {
            case "--scene":
                if (!value) usage();
                scene = value;
                index += 1;
                break;
            case "--out":
                if (!value) usage();
                output = value;
                index += 1;
                break;
            case "--title":
                if (!value) usage();
                title = value;
                index += 1;
                break;
            case "--width":
                width = parsePositiveInteger(value, flag);
                index += 1;
                break;
            case "--height":
                height = parsePositiveInteger(value, flag);
                index += 1;
                break;
            case "--search":
                if (!value) usage();
                search = value;
                index += 1;
                break;
            case "--initial-search":
                if (value === undefined) usage();
                initialSearch = value;
                index += 1;
                break;
            case "--site-root":
                if (!value) usage();
                siteRoot = value;
                index += 1;
                break;
            case "--site-public-dir":
                if (!value) usage();
                sitePublicDir = value;
                index += 1;
                break;
            case "--page-entry":
                if (!value) usage();
                pageEntry = value;
                index += 1;
                break;
            case "--public-dir":
                if (!value) usage();
                publicDir = value;
                index += 1;
                break;
            case "--condition":
                if (!value) usage();
                conditions.push(value);
                index += 1;
                break;
            case "--incremental":
                incremental = true;
                break;
            case "--mirror-public-dir":
                mirrorPublicDir = true;
                break;
            case "--public-url":
                if (!value) usage();
                publicUrl = value;
                index += 1;
                break;
            case "--site-url":
                if (!value) usage();
                siteUrl = value;
                index += 1;
                break;
            case "--env": {
                const equals = value?.indexOf("=") ?? -1;
                if (!value || equals <= 0)
                    throw new Error("--env expects NAME=value.");
                environment.set(
                    value.slice(0, equals),
                    value.slice(equals + 1),
                );
                index += 1;
                break;
            }
            case "--id-diagnostics":
                idDiagnostics = true;
                break;
            default:
                throw new Error(`Unknown argument '${flag}'.`);
        }
    }

    const shared: SharedCliOptions = {
        environment: Object.fromEntries(environment),
        ...(width ? { width } : {}),
        ...(height ? { height } : {}),
        ...(siteUrl ? { siteUrl } : {}),
    };

    if (scene !== undefined) {
        if (input !== undefined) {
            throw new Error("--scene cannot be combined with an entry path.");
        }
        if (incremental)
            throw new Error(
                "--incremental is for an entry path; use scene -- compile for registered scenes.",
            );
        const registryOwned = [
            ...(title !== undefined ? ["--title"] : []),
            ...(search !== undefined ? ["--search"] : []),
            ...(initialSearch !== undefined ? ["--initial-search"] : []),
            ...(publicDir !== undefined ? ["--public-dir"] : []),
            ...(mirrorPublicDir ? ["--mirror-public-dir"] : []),
            ...(publicUrl !== undefined ? ["--public-url"] : []),
            ...(siteRoot !== undefined ? ["--site-root"] : []),
            ...(sitePublicDir !== undefined ? ["--site-public-dir"] : []),
            ...(pageEntry !== undefined ? ["--page-entry"] : []),
            ...(idDiagnostics ? ["--id-diagnostics"] : []),
            ...(conditions.length > 0 ? ["--condition"] : []),
        ];
        if (registryOwned.length > 0) {
            throw new Error(
                `${registryOwned.join(", ")} cannot be combined with --scene; the registry entry owns them.`,
            );
        }
        return {
            ...shared,
            scene,
            ...(output ? { output } : {}),
        };
    }

    if (!input || !output) usage();

    return {
        ...shared,
        input,
        output,
        idDiagnostics,
        ...(title ? { title } : {}),
        ...(search ? { search } : {}),
        ...(initialSearch !== undefined ? { initialSearch } : {}),
        ...(publicDir ? { publicDir } : {}),
        mirrorPublicDir,
        incremental,
        ...(publicUrl ? { publicUrl } : {}),
        ...(siteRoot ? { siteRoot } : {}),
        ...(sitePublicDir ? { sitePublicDir } : {}),
        ...(pageEntry ? { pageEntry } : {}),
        conditions,
    };
}
