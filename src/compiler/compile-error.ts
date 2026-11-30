import type ts from "typescript";
import type { StorageDemand } from "./storage-demand.js";

/**
 * A refusal the compiler raises at a scene-source location: what `fail`
 * throws, and therefore the one error a probe that tries a lowering may
 * catch and keep looking past. Anything else escaping a lowering is an
 * internal error and must propagate.
 */
export class CompileError extends Error {
    public readonly fileName: string;
    public readonly line: number;
    public readonly column: number;
    /** The refusal text without its location prefix. */
    public readonly detail: string;
    /** The node the refusal was raised at, when the raiser had one. */
    public readonly subject: ts.Node | undefined;
    /**
     * @unjournaled The storage that would lower the refused construct, set
     * once on the refusal that carries it: a probe declines on the refusal,
     * and one that leaves every probe replays with it.
     */
    public demand: StorageDemand | undefined;

    public constructor(
        fileName: string,
        line: number,
        column: number,
        message: string,
        public readonly reason:
            | "unsupported"
            | "static-value-required"
            | "entry-scope-required"
            | "dynamic-storage-required"
            // A selection whose arms have no one native storage.
            | "mismatched-branches"
            // A read of a part generation cannot read (`unreadableValue`).
            | "unreadable-value" = "unsupported",
        subject?: ts.Node,
    ) {
        super(`${fileName}:${line}:${column}: ${message}`);
        this.name = "CompileError";
        this.fileName = fileName;
        this.line = line;
        this.column = column;
        this.detail = message;
        this.subject = subject;
    }
}

/** A refusal message's class, its shape: names, numbers and parenthesised detail elided. */
export function refusalClass(message: string): string {
    return message
        .replace(/'[^']*'/g, "'…'")
        .replace(/"[^"]*"/g, '"…"')
        .replace(/\([^()]*\)/g, "(…)")
        .replace(/\b\d+(?:\.\d+)?\b/g, "N");
}

/** `attempt`'s result, or nothing where it refuses (other errors propagate). */
export function unlessRefused<T>(attempt: () => T): T | undefined {
    try {
        return attempt();
    } catch (error) {
        if (error instanceof CompileError) return undefined;
        throw error;
    }
}

/** `attempt`'s result, or nothing where it needs a value known only at run time. */
export function unlessRuntimeValue<T>(attempt: () => T): T | undefined {
    try {
        return attempt();
    } catch (error) {
        if (
            error instanceof CompileError &&
            error.reason === "static-value-required"
        )
            return undefined;
        throw error;
    }
}
