import { relative } from "node:path";
import ts from "typescript";
import {
    declarationOrigin,
    resolvedSymbol,
    type DeclarationOrigin,
} from "../compiler/symbols.js";
import {
    functionOwner,
    functionOwnerName,
    unwrapExpression,
} from "../compiler/syntax.js";
import { sourceLocation } from "../source-location.js";
import type { IrRefusals } from "./compile.js";
import type { IrRefusal, RecordedRefusal } from "./refusal.js";

/**
 * Who does the work a refusal class needs: emission of a language
 * construct, the frontend's engine and platform reach (the pinned engine,
 * the default library, WebGPU), the browser document's host, or nothing
 * of its own: a cascade of an earlier refusal, whose weight is its cause's.
 */
export type RefusalGroup =
    "language" | "engine/platform" | "browser/DOM" | "cascade";

/** A refusal's site, as the inventory names it. */
export interface InventorySite {
    readonly file: string;
    readonly line: number;
    readonly column: number;
    /** The function holding the site, `<anonymous>`, or `<module>`. */
    readonly function: string;
    readonly message: string;
}

/** One refusal class across the entries. */
export interface InventoryClass {
    readonly construct: string;
    readonly group: RefusalGroup;
    /** Its refusals, each entry's counted. */
    readonly occurrences: number;
    /** Its distinct sites. */
    readonly sites: number;
    /** The entries it occurs in. */
    readonly entries: number;
    /**
     * The entries it blocks: whose first refusal (the one that stops a
     * compile, refusals throwing) it is.
     */
    readonly blocks: number;
    /** The lines of the units skipped for it, each line counted once, its cascades' included. */
    readonly weight: number;
    /** Its first five distinct sites, in the order the stages met them. */
    readonly first: readonly InventorySite[];
}

/** One recorded refusal of an entry. */
export interface InventoryRefusal extends InventorySite {
    readonly construct: string;
    readonly group: RefusalGroup;
    /** The skipped unit's first and last lines. */
    readonly unit: readonly [number, number];
    /** The lines of its unit no earlier refusal skipped. */
    readonly weight: number;
    /** The index, in this entry's refusals, of the refusal this one follows from. */
    readonly cascadeOf?: number;
}

/** The lines of a set of modules the inventory counts. */
export interface InventoryLines {
    /** Undefined when the frontend stopped before it knew the modules. */
    readonly reached: number | undefined;
    readonly skipped: number;
    readonly lowered: number | undefined;
}

/** One entry's inventory. */
export interface InventoryEntry {
    readonly entry: string;
    readonly lines: InventoryLines;
    /** Each module the entry runs, with its lines and those skipped. */
    readonly modules: readonly {
        readonly file: string;
        readonly lines: number;
        readonly skipped: number;
    }[];
    readonly refusals: readonly InventoryRefusal[];
    /** The refusal no unit enclosed, which stopped the stages. */
    readonly stopped?: InventorySite & { readonly construct: string };
}

/** An entry's refusals as plain data (`RefusalInventory.refused`). */
export interface RefusedEntry {
    readonly refusals: readonly {
        readonly site: InventorySite;
        readonly construct: string;
        readonly group: RefusalGroup;
        /** The skipped unit's file and its first and last lines. */
        readonly file: string;
        readonly unit: readonly [number, number];
        /** The index of the refusal this one follows from. */
        readonly cascadeOf?: number;
    }[];
    readonly stopped?: {
        readonly site: InventorySite;
        readonly construct: string;
        readonly group: RefusalGroup;
    };
    /** Each module the entry runs and its lines; absent where the frontend stopped before it knew them. */
    readonly modules?: readonly {
        readonly file: string;
        readonly lines: number;
    }[];
}

export interface InventoryReport {
    /** Every entry's reached modules together, each line counted once. */
    readonly lines: InventoryLines;
    readonly entries: readonly InventoryEntry[];
    /** Ranked by weight, then occurrences. */
    readonly classes: readonly InventoryClass[];
}

interface ClassTally {
    readonly construct: string;
    readonly group: RefusalGroup;
    occurrences: number;
    readonly sites: Map<string, InventorySite>;
    readonly entries: Set<string>;
    blocks: number;
    weight: number;
}

/**
 * The inventory of what the IR pipeline refuses over one or more entries
 * compiled in collect mode (`compileIrSource`'s `IrRefusals`): its refusal
 * classes with their occurrences, sites and weight, the lines of the units
 * skipped for them. Each skipped line is counted once, across entries
 * too, for the first refusal whose unit holds it; a cascade's lines count
 * for the refusal it follows from.
 */
export class RefusalInventory {
    private readonly classes = new Map<string, ClassTally>();
    private readonly entries: InventoryEntry[] = [];
    /** Each reached module's line count, by file name. */
    private readonly reached = new Map<string, number>();
    /** Each file's skipped lines. */
    private readonly skipped = new Map<string, Set<number>>();
    private unknownReach = false;

    /** @param root The directory site files are named relative to. */
    public constructor(private readonly root: string) {}

    /** Adds the refusals of an entry, named `entry` (a path or a scene id). */
    public add(entry: string, refused: IrRefusals): void {
        this.addRefused(entry, this.refused(refused));
    }

    /**
     * An entry's refusals as plain data, which an inventory of another
     * process tallies (`addRefused`): a registry scene compiles under its
     * own import conditions, in a process of its own.
     */
    public refused(refused: IrRefusals): RefusedEntry {
        const { checker, modules, refusals, stopped } = refused;
        const indices = new Map<RecordedRefusal, number>();
        return {
            refusals: refusals.map((record, index) => {
                indices.set(record, index);
                const { refusal, unit } = record;
                const cause =
                    refusal.cascadeOf && indices.get(refusal.cascadeOf);
                return {
                    site: this.site(refusal),
                    construct: refusal.construct,
                    group: refusalGroup(checker, refusal),
                    file: unit.getSourceFile().fileName,
                    unit: unitLines(unit),
                    ...(cause === undefined ? {} : { cascadeOf: cause }),
                };
            }),
            ...(stopped
                ? {
                      stopped: {
                          site: this.site(stopped),
                          construct: stopped.construct,
                          group: refusalGroup(checker, stopped),
                      },
                  }
                : {}),
            ...(modules
                ? {
                      modules: modules.map((module) => ({
                          file: module.fileName,
                          lines: module.getLineStarts().length,
                      })),
                  }
                : {}),
        };
    }

    /** Tallies an entry's refusals (`refused`), named `entry`. */
    public addRefused(entry: string, refused: RefusedEntry): void {
        const { modules, refusals, stopped } = refused;
        const entrySkipped = new Map<string, Set<number>>();
        const roots: ClassTally[] = [];
        const recorded = refusals.map((refusal, index): InventoryRefusal => {
            const { site, construct, group, file, unit, cascadeOf } = refusal;
            const tally = this.tally(construct, group);
            tally.occurrences++;
            tally.entries.add(entry);
            if (index === 0) tally.blocks++;
            const key = `${site.file}:${site.line}:${site.column}`;
            if (!tally.sites.has(key)) tally.sites.set(key, site);
            const root =
                (cascadeOf === undefined ? undefined : roots[cascadeOf]) ??
                tally;
            roots.push(root);
            const [first, last] = unit;
            const weight = countNew(this.skipped, file, first, last);
            countNew(entrySkipped, file, first, last);
            root.weight += weight;
            return {
                ...site,
                construct,
                group,
                unit,
                weight,
                ...(cascadeOf === undefined ? {} : { cascadeOf }),
            };
        });
        // A refusal no unit enclosed stopped the stages: it blocks the entry
        // where no refusal came before it.
        if (stopped) {
            const tally = this.tally(stopped.construct, stopped.group);
            tally.occurrences++;
            tally.entries.add(entry);
            if (refusals.length === 0) tally.blocks++;
        }
        if (modules)
            for (const module of modules)
                this.reached.set(module.file, module.lines);
        else this.unknownReach = true;
        this.entries.push({
            entry,
            lines: lines(
                modules &&
                    new Map(
                        modules.map((module) => [module.file, module.lines]),
                    ),
                entrySkipped,
            ),
            modules: (modules ?? []).map((module) => ({
                file: this.name(module.file),
                lines: module.lines,
                skipped: entrySkipped.get(module.file)?.size ?? 0,
            })),
            refusals: recorded,
            ...(stopped
                ? {
                      stopped: {
                          ...stopped.site,
                          construct: stopped.construct,
                      },
                  }
                : {}),
        });
    }

    public report(): InventoryReport {
        return {
            lines: lines(
                this.unknownReach ? undefined : this.reached,
                this.skipped,
            ),
            entries: this.entries,
            classes: [...this.classes.values()]
                .map((tally): InventoryClass => ({
                    construct: tally.construct,
                    group: tally.group,
                    occurrences: tally.occurrences,
                    sites: tally.sites.size,
                    entries: tally.entries.size,
                    blocks: tally.blocks,
                    weight: tally.weight,
                    first: [...tally.sites.values()].slice(0, 5),
                }))
                .sort(
                    (a, b) =>
                        b.weight - a.weight ||
                        b.occurrences - a.occurrences ||
                        a.construct.localeCompare(b.construct),
                ),
        };
    }

    private tally(construct: string, group: RefusalGroup): ClassTally {
        // A class's group is its first refusal's: a construct is one kind of work.
        let tally = this.classes.get(construct);
        if (!tally) {
            tally = {
                construct,
                group,
                occurrences: 0,
                sites: new Map(),
                entries: new Set(),
                blocks: 0,
                weight: 0,
            };
            this.classes.set(construct, tally);
        }
        return tally;
    }

    private site(refusal: IrRefusal): InventorySite {
        const { file, line, character } = sourceLocation(refusal.site);
        return {
            file: this.name(file.fileName),
            line,
            column: character,
            function: functionOwnerName(functionOwner(refusal.site)),
            message: refusal.detail,
        };
    }

    private name(file: string): string {
        return relative(this.root, file).replace(/\\/g, "/");
    }
}

/** A unit's first and last lines, 1-based. */
function unitLines(unit: ts.Node): [number, number] {
    const file = unit.getSourceFile();
    return [
        file.getLineAndCharacterOfPosition(unit.getStart(file)).line + 1,
        file.getLineAndCharacterOfPosition(unit.end).line + 1,
    ];
}

/** Marks lines `first` to `last` of `file` skipped; how many were not yet. */
function countNew(
    skipped: Map<string, Set<number>>,
    file: string,
    first: number,
    last: number,
): number {
    let lines = skipped.get(file);
    if (!lines) {
        lines = new Set();
        skipped.set(file, lines);
    }
    let added = 0;
    for (let line = first; line <= last; line++)
        if (!lines.has(line)) {
            lines.add(line);
            added++;
        }
    return added;
}

/** The lines of the reached modules, and of those the skipped ones. */
function lines(
    reached: ReadonlyMap<string, number> | undefined,
    skipped: ReadonlyMap<string, ReadonlySet<number>>,
): InventoryLines {
    if (!reached) {
        let count = 0;
        for (const lines of skipped.values()) count += lines.size;
        return { reached: undefined, skipped: count, lowered: undefined };
    }
    let total = 0;
    let count = 0;
    for (const [file, lineCount] of reached) {
        total += lineCount;
        count += skipped.get(file)?.size ?? 0;
    }
    return { reached: total, skipped: count, lowered: total - count };
}

/**
 * A refusal's group: its origin's (`IrRefusal.origin`), the engine's
 * reach, facts and spelling, or the browser's document; else what its
 * site names, the declaration of
 * the outermost name of its access or call chain declared outside the
 * program (`canvas.getContext` is the DOM's, `new Map` the default
 * library's).
 */
function refusalGroup(
    checker: ts.TypeChecker,
    refusal: IrRefusal,
): RefusalGroup {
    if (refusal.cascadeOf) return "cascade";
    if (refusal.origin === "engine") return "engine/platform";
    if (refusal.origin === "browser") return "browser/DOM";
    const origin = siteOrigin(checker, refusal.site);
    return origin === "dom"
        ? "browser/DOM"
        : origin === undefined || origin === "program"
          ? "language"
          : "engine/platform";
}

function siteOrigin(
    checker: ts.TypeChecker,
    site: ts.Node,
): DeclarationOrigin | undefined {
    for (let node: ts.Node | undefined = site; node;) {
        // Past `()`, `as`, `!` and `satisfies`: the value they wrap names it.
        if (ts.isExpression(node)) node = unwrapExpression(node);
        const name = ts.isPropertyAccessExpression(node)
            ? node.name
            : ts.isIdentifier(node) || ts.isPrivateIdentifier(node)
              ? node
              : undefined;
        const origin = name && declaredOrigin(checker, name);
        if (origin && origin !== "program") return origin;
        node =
            ts.isPropertyAccessExpression(node) ||
            ts.isElementAccessExpression(node) ||
            ts.isCallExpression(node) ||
            ts.isNewExpression(node) ||
            ts.isAwaitExpression(node) ||
            ts.isTypeOfExpression(node) ||
            ts.isVoidExpression(node) ||
            ts.isSpreadElement(node) ||
            ts.isTaggedTemplateExpression(node)
                ? ts.isTaggedTemplateExpression(node)
                    ? node.tag
                    : node.expression
                : undefined;
    }
    return undefined;
}

/** Where the declaration a name resolves to, through aliases, comes from. */
function declaredOrigin(
    checker: ts.TypeChecker,
    name: ts.Node,
): DeclarationOrigin | undefined {
    const declaration = resolvedSymbol(checker, name)?.declarations?.[0];
    return declaration && declarationOrigin(declaration);
}
