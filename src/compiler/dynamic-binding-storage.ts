import ts from "typescript";
import type { DataType } from "./data-types.js";
import type { NativeRecordStorageDemand } from "./native-record-storage.js";

/** Storage choices survive replay; generated type names belong to one registry. */
export type DynamicBindingStorage =
    | "source"
    | "array"
    | "error-array"
    | "callback"
    /**
     * A hoisted `var` a function may read before its assignment: its
     * declared type, undefined until assigned.
     */
    | "unassigned"
    | { nativeHandle: DataType<"handle"> }
    /** An array binding holding elements as an array assigned to it does. */
    | { elements: DataType }
    | { callable: NativeRecordStorageDemand }
    | { nativeType: ts.Type; node: ts.Expression };






















