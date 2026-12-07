import ts from "typescript";

/**
 * Where lowering stored a record of one type as another and the copy was
 * observable: the record and the type joined into one object. `element`:
 * through an array also held as an array of the other type; `assertion`:
 * through `x as T`; `spread`: a spread copying such a record's absence.
 */
export interface RecordJoin {
    readonly source: ts.Type;
    readonly target: ts.Type;
    /**
     * `construction`: a fresh object literal's records, read only as the
     * target type, are built in the target's layout (the source is no shape).
     */
    readonly kind:
        "value" | "element" | "assertion" | "spread" | "construction";
}
