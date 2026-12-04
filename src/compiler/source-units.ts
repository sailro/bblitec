import {
    dirname,
    extname,
    isAbsolute,
    relative,
    resolve,
    sep,
} from "node:path";
import { cppTokens } from "./cpp-identifiers.js";

export type NativeFunctionDefinition = {
    lines: readonly string[];
} & (
    | { kind: "function"; source: string; prototype: string }
    | { kind: "template"; name: string; prototype?: string }
);

/** A namespace-level definition and the source that owns its implementation. */
export interface NativeDefinition {
    source: string;
    definition: string;
}

export interface DataPreamble {
    standalone: string;
    shared: string;
    definitions: NativeDefinition[];
}

export interface SourceUnit {
    source: string;
    path: string;
    realm?: string;
}

export interface ApplicationCpp {
    /** Standalone projection for compiler inspection and native semantic fixtures. */
    cpp: string;
    files: ReadonlyMap<string, string>;
    sourceUnits: SourceUnit[];
}

/** Mirror sibling imports without letting parent paths escape the output tree. */
export function commonSourceDirectory(
    entry: string,
    sources: Iterable<string>,
): string {
    let root = dirname(resolve(entry));
    for (const source of sources) {
        for (;;) {
            const path = relative(root, resolve(source));
            if (
                path !== ".." &&
                !path.startsWith(`..${sep}`) &&
                !isAbsolute(path)
            )
                break;
            const parent = dirname(root);
            if (parent === root)
                throw new Error(
                    `Sources have no common directory: ${entry}, ${source}`,
                );
            root = parent;
        }
    }
    return root;
}

/** A source's path from `root`, spelled the same on every platform. */
export function sourcePath(root: string, source: string): string {
    return relative(root, resolve(source)).replaceAll("\\", "/");
}

export function sourceUnitStem(root: string, source: string): string {
    const path = sourcePath(root, source);
    return path.slice(0, path.length - extname(path).length);
}

/**
 * The most generated code one translation unit holds, counted in identifier
 * tokens: the code a compiler analyses and optimizes, where literal data
 * tables cost little. A source whose definitions exceed it compiles as
 * several units, so no one unit bounds an application's parallel build; each
 * further unit repeats the instantiations its code shares with the others,
 * so the budget keeps parts few. A definition larger than it is a unit alone.
 */
export const unitMaximumWeight = 12_000;

/** What one pass over a piece of code finds: the names it uses and its weight. */
export interface CodeScan {
    readonly identifiers: ReadonlySet<string>;
    /** Identifier tokens, repeats included ({@link unitMaximumWeight}). */
    readonly weight: number;
}

export function scanCode(code: string): CodeScan {
    const identifiers = new Set<string>();
    let weight = 0;
    for (const token of cppTokens(code)) {
        if (token.kind !== "identifier") continue;
        identifiers.add(token.text);
        weight++;
    }
    return { identifiers, weight };
}

/** Transitive template dependencies, including recursive definitions only once. */
export function templateReach(
    templates: ReadonlyMap<string, CodeScan>,
): (identifiers: Iterable<string>) => ReadonlySet<string> {
    return (identifiers) => {
        const reached = new Set<string>();
        const visit = (names: Iterable<string>): void => {
            for (const name of names) {
                const definition = templates.get(name);
                if (!definition || reached.has(name)) continue;
                reached.add(name);
                visit(definition.identifiers);
            }
        };
        if (templates.size) visit(identifiers);
        return reached;
    };
}

/**
 * What one piece of a unit costs a part. Its code and the template
 * definitions it reaches count toward the unit budget; a template, and every
 * distinct name the code uses (a record, an environment, a runtime
 * function), is compiled once per part however many of its pieces use it,
 * so pieces sharing them belong together.
 */
interface PieceCost {
    readonly code: number;
    /** Template definitions the piece reaches, by their code weight. */
    readonly templates: ReadonlyMap<string, number>;
    /** What the part compiles for the piece: its templates and names. */
    readonly shared: ReadonlyMap<string, number>;
}

/** A distinct name's weight when grouping pieces: the instantiations it brings. */
const sharedNameWeight = 20;

function pieceCost(
    piece: CodeScan,
    reachedTemplates: (identifiers: Iterable<string>) => ReadonlySet<string>,
    templateWeight: (name: string) => number,
): PieceCost {
    const templates = new Map<string, number>();
    for (const name of reachedTemplates(piece.identifiers))
        templates.set(name, templateWeight(name));
    const shared = new Map<string, number>();
    for (const name of piece.identifiers) shared.set(name, sharedNameWeight);
    for (const [name, weight] of templates) shared.set(name, weight);
    return { code: piece.weight, templates, shared };
}

/**
 * Splits a unit's pieces into parts of at most the unit budget, grouping
 * pieces that share templates and names so each part compiles as few of
 * them again as it can. A part starts from the heaviest piece left (the
 * first piece, when it is pinned there) and then takes, while the budget
 * holds, the piece that brings the least new shared weight per unit of its
 * own code. Pieces keep their order within a part, and parts are ordered by
 * their first piece.
 */
export function packUnitParts<Piece extends { readonly scan: CodeScan }>(
    pieces: readonly Piece[],
    reachedTemplates: (identifiers: Iterable<string>) => ReadonlySet<string>,
    templateWeight: (name: string) => number,
    pinFirst: boolean,
): Piece[][] {
    const costs = pieces.map((piece) =>
        pieceCost(piece.scan, reachedTemplates, templateWeight),
    );
    const allTemplates = new Map<string, number>();
    let whole = 0;
    for (const cost of costs) {
        whole += cost.code;
        for (const [name, weight] of cost.templates)
            allTemplates.set(name, weight);
    }
    for (const weight of allTemplates.values()) whole += weight;
    if (whole <= unitMaximumWeight || pieces.length <= 1) return [[...pieces]];
    const users = new Map<string, number[]>();
    for (const [index, cost] of costs.entries())
        for (const name of cost.shared.keys()) {
            const list = users.get(name);
            if (list) list.push(index);
            else users.set(name, [index]);
        }
    const unassigned = new Set(pieces.keys());
    const parts: number[][] = [];
    while (unassigned.size > 0) {
        const seed =
            pinFirst && parts.length === 0
                ? 0
                : [...unassigned].reduce((best, index) =>
                      costs[index]!.code > costs[best]!.code ? index : best,
                  );
        const part = [seed];
        unassigned.delete(seed);
        const held = new Set<string>();
        let weight = 0;
        // What each piece would add to the budget, and to shared weight.
        const addedBudget = new Map<number, number>();
        const addedShared = new Map<number, number>();
        for (const index of unassigned) {
            const cost = costs[index]!;
            let templates = 0;
            for (const templateWeight of cost.templates.values())
                templates += templateWeight;
            let shared = 0;
            for (const sharedWeight of cost.shared.values())
                shared += sharedWeight;
            addedBudget.set(index, cost.code + templates);
            addedShared.set(index, shared);
        }
        const hold = (index: number): void => {
            const cost = costs[index]!;
            weight += cost.code;
            for (const [name, sharedWeight] of cost.shared) {
                if (held.has(name)) continue;
                held.add(name);
                const templateWeight = cost.templates.get(name) ?? 0;
                weight += templateWeight;
                for (const user of users.get(name)!) {
                    if (!addedShared.has(user)) continue;
                    addedShared.set(
                        user,
                        addedShared.get(user)! - sharedWeight,
                    );
                    addedBudget.set(
                        user,
                        addedBudget.get(user)! - templateWeight,
                    );
                }
            }
        };
        hold(seed);
        for (;;) {
            let best: number | undefined;
            let bestScore = Infinity;
            for (const [index, shared] of addedShared) {
                if (weight + addedBudget.get(index)! > unitMaximumWeight)
                    continue;
                const score = shared / (costs[index]!.code + 1);
                if (score < bestScore) {
                    best = index;
                    bestScore = score;
                }
            }
            if (best === undefined) break;
            part.push(best);
            unassigned.delete(best);
            addedShared.delete(best);
            addedBudget.delete(best);
            hold(best);
        }
        parts.push(part.sort((a, b) => a - b));
    }
    return parts
        .sort((a, b) => a[0]! - b[0]!)
        .map((part) => part.map((index) => pieces[index]!));
}
