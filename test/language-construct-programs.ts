import { readFileSync } from "node:fs";

/** A self-checking TypeScript program of the repository's tests. */
export interface CorpusProgram {
    readonly name: string;
    readonly source: string;
}

/**
 * The corpus the compiler is measured on (`test/fixtures/ir-corpus.json`):
 * the self-checking programs of the language-constructs tests and of the
 * native tests that ran them, none importing another module.
 */
export function irCorpusPrograms(): CorpusProgram[] {
    const corpus: unknown = JSON.parse(
        readFileSync("test/fixtures/ir-corpus.json", "utf8"),
    );
    if (!Array.isArray(corpus)) throw new Error("ir-corpus.json: a list");
    return corpus.map((entry: unknown) => {
        const { name, source } = (entry ?? {}) as Record<string, unknown>;
        if (typeof name !== "string" || typeof source !== "string")
            throw new Error("ir-corpus.json: { name, source } entries");
        return { name, source };
    });
}
