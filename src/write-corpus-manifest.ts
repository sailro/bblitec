import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { evaluatedEntryPath } from "./bake-cache.js";
import { suiteBrowserModule } from "./capture-suite-reference.js";
import { getScene, sceneReferencePage } from "./scene-registry.js";
import { readBabylonLiteCorpus } from "./upstream-corpus.js";
import {
    findRepositoryRoot,
    readUpstreamPin,
    repositoryRelativePath,
} from "./upstream-source.js";
import { type ParsedFlags, runCli } from "./tooling/flags.js";

/**
 * Rewrites `reference/exact-corpus-manifest.json` after an upstream pin bump.
 *
 * The manifest is golden PROVENANCE: per registered scene it records the corpus
 * source digest, the golden's own bytes, the digest of the module the capture
 * harness builds, and the query the golden was captured at. A bump moves the
 * module digest for two reasons it can prove: the browser module embeds the
 * pin in curated asset URLs (the BRDF LUT's URL carries the source commit), so
 * `moduleSha256` moves for every scene that fetches one; and upstream may edit
 * a registered scene's source, which moves `sourceSha256` through the corpus
 * manifest (itself re-derived from the upstream tree by `corpus:verify`) and
 * the module with it.
 *
 * That is why this is a command rather than a hand edit. Rewriting the column
 * blindly would launder a real change into the provenance record: a digest that
 * moved because the harness composes something different, or because a pose
 * changed, is indistinguishable from pin churn once the new value is written.
 * So every move must be EXPLAINED: composing the row's PREVIOUS source under
 * the previous pin has to reproduce the committed digest — the previous
 * source read from the git tree the rows were written against — and the
 * columns a bump must not touch refuse rather than being rewritten:
 *
 * - `referenceSha256` is the golden's own bytes. A golden that moved is a
 *   behaviour change to investigate; recapturing one is its own deliberate
 *   operation (`parity <id> --recapture-reference`), and a scene whose
 *   source moved is named so that operation is not forgotten.
 * - `capturedAt` records when the goldens were captured, not when this file
 *   was written.
 *
 * `--adopt-reference <id>` records such a deliberate recapture: it moves only
 * that row's `referenceSha256` and `capturedAt`, and only while every other
 * input the row pins still holds (`adoptRecapturedRow`).
 */

/** One scene's row, as the manifest stores it. */
interface ExactCorpusReference {
    id: string;
    sourceSha256: string;
    reference: string;
    referenceSha256: string;
    moduleSha256: string;
    capturedAt?: string;
    referenceHostPage?: string;
    referenceHostPageSha256?: string;
    referenceSearch?: string;
}

interface ExactCorpusDocument {
    sourceVersion: string;
    capturedAt: string;
    scenes: ExactCorpusReference[];
}

/** The pinned pair a set of rows was written under. */
interface UpstreamPinPair {
    version: string;
    sourceVersion: string;
}

const MANIFEST_PATH = "reference/exact-corpus-manifest.json";

/** The manifest's own serialization, which round-trips byte-for-byte. */
function serialize(document: ExactCorpusDocument): string {
    return `${JSON.stringify(document, null, 4)}\n`;
}

function sha256(bytes: Buffer | string): string {
    return createHash("sha256").update(bytes).digest("hex");
}

/** What a rewrite moved, for the caller to report. */
interface ManifestRewrite {
    /** The serialized document, whether or not it was written. */
    content: string;
    /** True when it differs from what is on disk. */
    changed: boolean;
    /** Scenes whose `moduleSha256` moved, each explained. */
    movedModules: string[];
    /**
     * The subset whose source moved with the bump: their goldens must be
     * recaptured under the edited source, a separate deliberate operation
     * the report names them for.
     */
    movedSources: string[];
    /** How many rows were considered. */
    rows: number;
    /** The pin the rows now describe. */
    sourceVersion: string;
}

/**
 * Re-derives every column a bump may move and refuses the ones it may not.
 *
 * `previous` is the pin the committed rows were written under, and
 * `previousTree` the git tree whose corpus sources they were composed from;
 * together they are what makes "explained" checkable at all.
 */
function rewriteExactCorpusManifest(
    previous: UpstreamPinPair,
    repositoryRoot = findRepositoryRoot(),
    previousTree = "HEAD",
): ManifestRewrite {
    const path = resolve(repositoryRoot, MANIFEST_PATH);
    const original = readFileSync(path, "utf8");
    const document = JSON.parse(original) as ExactCorpusDocument;

    // The writer is trustworthy only if it reproduces the committed bytes
    // before changing any of them; otherwise a rewrite reformats the whole
    // file and buries the columns that actually moved.
    if (serialize(document) !== original) {
        throw new Error(
            `${MANIFEST_PATH} does not round-trip through this writer's ` +
                "serialization; refusing rather than reformatting every row.",
        );
    }

    const current = readUpstreamPin(repositoryRoot);
    const corpus = readBabylonLiteCorpus(repositoryRoot);
    const corpusScenes = new Map(
        corpus.scenes.map((entry) => [entry.id, entry.sha256]),
    );

    const movedModules: string[] = [];
    const movedSources: string[] = [];
    document.sourceVersion = corpus.sourceVersion;

    for (const row of document.scenes) {
        const scene = getScene(row.id);
        const parity = scene.parity;
        if (!parity) {
            throw new Error(`${row.id} has no registry parity entry.`);
        }

        const sourceSha256 = corpusScenes.get(row.id);
        if (sourceSha256 === undefined) {
            throw new Error(
                `${row.id} is in ${MANIFEST_PATH} but not in the corpus manifest.`,
            );
        }
        // The scene's own source is the module's other input: a bump that
        // edits a registered scene upstream moves this column and the
        // module digest with it, and the move is then explained by
        // composing the PREVIOUS source, not by the edit's existence.
        const sourceMoved = row.sourceSha256 !== sourceSha256;
        row.sourceSha256 = sourceSha256;

        // The golden is evidence, not a row to refresh.
        const golden = sha256(
            readFileSync(resolve(repositoryRoot, row.reference)),
        );
        if (
            row.referenceHostPage !== sceneReferencePage(scene).hostPage ||
            (row.referenceHostPage &&
                row.referenceHostPageSha256 !==
                    sha256(
                        readFileSync(
                            resolve(repositoryRoot, row.referenceHostPage),
                        ),
                    ))
        ) {
            throw new Error(
                `${row.id}: host HTML differs from golden provenance; explicit reference adoption is required.`,
            );
        }
        if (golden !== row.referenceSha256) {
            throw new Error(
                `${row.id}: the golden at ${row.reference} no longer matches its ` +
                    "recorded digest. Recapturing a reference is a deliberate " +
                    "operation, so this writer refuses rather than adopting the " +
                    "new bytes.",
            );
        }

        const composed = suiteBrowserModule(
            scene.source,
            undefined,
            parity.referenceTimeSeconds,
            parity.referenceAnimationGroups,
            parity.referenceFrame,
            parity.independentEngines,
        );
        const digest = sha256(composed);
        if (digest !== row.moduleSha256) {
            const pinOnly = moduleMoveExplainedByPin(
                composed,
                row.moduleSha256,
                previous,
                current,
            );
            if (!pinOnly) {
                // The captured program can move without the catalogued entry
                // moving: a right-handed twin imports its left-handed sibling.
                const entry = repositoryRelativePath(
                    repositoryRoot,
                    evaluatedEntryPath(resolve(repositoryRoot, scene.source)),
                );
                const previousComposed = suiteBrowserModule(
                    scene.source,
                    () => previousSource(repositoryRoot, previousTree, entry),
                    parity.referenceTimeSeconds,
                    parity.referenceAnimationGroups,
                    parity.referenceFrame,
                    parity.independentEngines,
                );
                assertExplainedByPin(row, previousComposed, previous, current);
            }
            if (!pinOnly || sourceMoved) movedSources.push(row.id);
            row.moduleSha256 = digest;
            movedModules.push(row.id);
        }

        if (parity.referenceSearch === undefined) delete row.referenceSearch;
        else row.referenceSearch = parity.referenceSearch;
    }

    const content = serialize(document);
    return {
        content,
        changed: content !== original,
        movedModules,
        movedSources,
        rows: document.scenes.length,
        sourceVersion: corpus.sourceVersion,
    };
}

/** What the repository holds now for one row's inputs. */
interface ReferenceInputs {
    corpusSha256: string;
    moduleSha256: string;
    referenceSearch: string | undefined;
    referenceHostPage: string | undefined;
    referenceHostPageSha256: string | undefined;
    goldenSha256: string;
    /** When the golden's bytes were written, as an ISO timestamp. */
    goldenWrittenAt: string;
}

/**
 * A provenance row after adopting a recaptured golden. A recapture replaces
 * the reference image of an unchanged capture -- the same corpus source, the
 * same composed module (so the same pin and pose), the same query and host
 * page -- so any other input that moved is a change to explain first, and a
 * golden whose bytes did not move has nothing to adopt.
 */
export function adoptRecapturedRow(
    row: ExactCorpusReference,
    inputs: ReferenceInputs,
): ExactCorpusReference {
    const moved = [
        row.sourceSha256 !== inputs.corpusSha256 && "corpus source",
        row.moduleSha256 !== inputs.moduleSha256 && "capture module",
        row.referenceSearch !== inputs.referenceSearch && "capture query",
        (row.referenceHostPage !== inputs.referenceHostPage ||
            row.referenceHostPageSha256 !== inputs.referenceHostPageSha256) &&
            "host page",
    ].filter((entry): entry is string => entry !== false);
    if (moved.length > 0) {
        throw new Error(
            `${row.id}: ${moved.join(", ")} moved since the golden was captured; ` +
                "a recapture adopts new reference bytes of an unchanged capture only.",
        );
    }
    if (row.referenceSha256 === inputs.goldenSha256) {
        throw new Error(
            `${row.id}: the golden matches its recorded digest; there is no recapture to adopt.`,
        );
    }
    return {
        ...row,
        referenceSha256: inputs.goldenSha256,
        capturedAt: inputs.goldenWrittenAt,
    };
}

/** The first row of a newly registered scene: its first capture, pinned whole. */
function newReferenceRow(
    id: string,
    reference: string,
    inputs: ReferenceInputs,
): ExactCorpusReference {
    return {
        id,
        sourceSha256: inputs.corpusSha256,
        reference,
        referenceSha256: inputs.goldenSha256,
        moduleSha256: inputs.moduleSha256,
        ...(inputs.referenceSearch !== undefined
            ? { referenceSearch: inputs.referenceSearch }
            : {}),
        ...(inputs.referenceHostPage !== undefined &&
        inputs.referenceHostPageSha256 !== undefined
            ? {
                  referenceHostPage: inputs.referenceHostPage,
                  referenceHostPageSha256: inputs.referenceHostPageSha256,
              }
            : {}),
        capturedAt: inputs.goldenWrittenAt,
    };
}

/** `adoptRecapturedRow` for one registered scene, over the repository. */
function adoptRecapturedReference(
    id: string,
    repositoryRoot = findRepositoryRoot(),
): { content: string; changed: boolean } {
    const path = resolve(repositoryRoot, MANIFEST_PATH);
    const original = readFileSync(path, "utf8");
    const document = JSON.parse(original) as ExactCorpusDocument;
    if (serialize(document) !== original) {
        throw new Error(
            `${MANIFEST_PATH} does not round-trip through this writer's ` +
                "serialization; refusing rather than reformatting every row.",
        );
    }
    const corpus = readBabylonLiteCorpus(repositoryRoot);
    if (document.sourceVersion !== corpus.sourceVersion) {
        throw new Error(
            `${MANIFEST_PATH} describes ${document.sourceVersion}, not the pinned ` +
                `corpus ${corpus.sourceVersion}; bring it to the pin first.`,
        );
    }
    const index = document.scenes.findIndex((row) => row.id === id);
    const row = document.scenes[index];
    const scene = getScene(id);
    const parity = scene.parity;
    if (!parity) throw new Error(`${id} has no registry parity entry.`);
    const { hostPage } = sceneReferencePage(scene);
    const corpusSha256 = corpus.scenes.find((entry) => entry.id === id)?.sha256;
    if (corpusSha256 === undefined) {
        throw new Error(`${id} is not in the corpus manifest.`);
    }
    // A scene's golden lives at its registry reference path.
    const reference =
        row?.reference ?? `reference/${id}/babylon-lite-golden.png`;
    const golden = resolve(repositoryRoot, reference);
    const inputs: ReferenceInputs = {
        corpusSha256,
        moduleSha256: sha256(
            suiteBrowserModule(
                scene.source,
                undefined,
                parity.referenceTimeSeconds,
                parity.referenceAnimationGroups,
                parity.referenceFrame,
                parity.independentEngines,
            ),
        ),
        referenceSearch: parity.referenceSearch,
        referenceHostPage: hostPage,
        referenceHostPageSha256:
            hostPage === undefined
                ? undefined
                : sha256(readFileSync(resolve(repositoryRoot, hostPage))),
        goldenSha256: sha256(readFileSync(golden)),
        goldenWrittenAt: statSync(golden).mtime.toISOString(),
    };
    if (row) document.scenes[index] = adoptRecapturedRow(row, inputs);
    else {
        // A newly registered scene's first row, in the corpus catalog's order.
        const order = corpus.scenes.map((entry) => entry.id);
        const at = order.indexOf(id);
        const next = document.scenes.findIndex(
            (entry) => order.indexOf(entry.id) > at,
        );
        document.scenes.splice(
            next < 0 ? document.scenes.length : next,
            0,
            newReferenceRow(id, reference, inputs),
        );
    }
    const content = serialize(document);
    return { content, changed: content !== original };
}

/**
 * Whether the pin alone explains a moved module digest.
 *
 * The composed module is the scene source plus the injected pose plus the
 * pinned package's own URLs, so substituting the new version and commit back
 * to the previous pair must reproduce the recorded digest exactly. Anything
 * else means the scene, the pose or the harness moved — a finding, not churn.
 *
 * Kept a predicate over the composed TEXT rather than folded into the caller,
 * so the rule the whole writer rests on is checkable without a repository
 * tree to point it at.
 */
export function moduleMoveExplainedByPin(
    composed: string,
    recordedDigest: string,
    previous: UpstreamPinPair,
    current: UpstreamPinPair,
): boolean {
    const reverted = composed
        .split(current.sourceVersion)
        .join(previous.sourceVersion)
        .split(current.version)
        .join(previous.version);
    return sha256(reverted) === recordedDigest;
}

function assertExplainedByPin(
    row: ExactCorpusReference,
    composed: string,
    previous: UpstreamPinPair,
    current: UpstreamPinPair,
): void {
    if (
        moduleMoveExplainedByPin(composed, row.moduleSha256, previous, current)
    ) {
        return;
    }
    throw new Error(
        `${row.id}: its capture module moved for a reason the bump does not ` +
            "explain -- composing its previous source and reverting the package " +
            "version and source commit does not reproduce the recorded digest. " +
            "A bump moves this column only through the pinned URLs the module " +
            "embeds and the scene's own edit, so this is a change to read rather " +
            "than a row to rewrite.",
    );
}

/** A corpus file as the given git tree holds it. */
function previousSource(
    repositoryRoot: string,
    tree: string,
    path: string,
): string {
    return execFileSync("git", ["show", `${tree}:${path}`], {
        cwd: repositoryRoot,
        encoding: "utf8",
        maxBuffer: 1 << 26,
    });
}

async function main(parsed: ParsedFlags): Promise<void> {
    const adopt = parsed.values.get("--adopt-reference");
    const version = parsed.values.get("--previous-version");
    const sourceVersion = parsed.values.get("--previous-commit");
    if (adopt !== undefined) {
        if (version !== undefined || sourceVersion !== undefined) {
            throw new Error(
                "corpus:manifest: --adopt-reference records one recapture and does not compose with a pin bump.",
            );
        }
        const root = findRepositoryRoot();
        const result = adoptRecapturedReference(adopt, root);
        if (!parsed.flags.has("--write")) {
            console.log(
                `${adopt}: the recaptured golden can be adopted. Dry run: pass --write to record it.`,
            );
            return;
        }
        writeFileSync(resolve(root, MANIFEST_PATH), result.content);
        console.log(
            `Recorded ${adopt}'s recaptured golden in ${MANIFEST_PATH}`,
        );
        return;
    }
    if (!version || !sourceVersion) {
        throw new Error(
            "corpus:manifest needs --previous-version and --previous-commit, or --adopt-reference; see --help.",
        );
    }

    const root = findRepositoryRoot();
    const result = rewriteExactCorpusManifest(
        { version, sourceVersion },
        root,
        parsed.values.get("--previous-tree") ?? "HEAD",
    );
    console.log(
        `${result.movedModules.length} of ${result.rows} capture module digest(s) ` +
            `moved, each explained by the pin at ${result.sourceVersion}` +
            (result.movedSources.length > 0
                ? `, ${result.movedSources.length} of them under an edited source ` +
                  `(${result.movedSources.join(", ")}: recapture their goldens ` +
                  "under the edited source)."
                : "."),
    );
    if (!result.changed) {
        console.log(`${MANIFEST_PATH} is already current.`);
        return;
    }
    if (!parsed.flags.has("--write")) {
        console.log("Dry run: pass --write to rewrite.");
        return;
    }
    writeFileSync(resolve(root, MANIFEST_PATH), result.content);
    console.log(`Wrote ${MANIFEST_PATH}`);
}

runCli(
    import.meta.url,
    {
        name: "corpus:manifest",
        flags: {
            value: [
                "--previous-version",
                "--previous-commit",
                "--previous-tree",
                "--adopt-reference",
            ],
            boolean: ["--write"],
        },
        summary:
            "rewrite the exact corpus manifest after a pin bump (--previous-version <v> --previous-commit <sha>, --previous-tree <git ref, default HEAD>) or record one recaptured golden (--adopt-reference <id>); --write writes it",
        notes: [
            "The previous pin and tree are what make a moved module digest checkable: composing the previous source and reverting the pin must reproduce the committed value, or the move is a finding rather than churn.",
        ],
    },
    main,
);
