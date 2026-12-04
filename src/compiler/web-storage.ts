import type { DataType } from "./data-types.js";
import { type Value } from "./types.js";

const stringType: DataType = { kind: "string" };

/** The reached Web Storage surface. */
export const STORAGE_METHODS: ReadonlySet<string> = new Set([
    "getItem",
    "setItem",
    "removeItem",
]);

/** Each Web Storage area: the native object its methods read, and the feature it reaches. */
export const WEB_STORAGE_AREAS = {
    localStorage: {
        cpp: "bbl::js::local_storage_object()",
        feature: "storage:local",
    },
    sessionStorage: {
        cpp: "bbl::js::session_storage_object()",
        feature: "storage:session",
    },
} as const;

/**
 * A storage object and its methods. Each method reads the area's own
 * operation from the object, so `cpp` must name an already evaluated area.
 */
export function storageValue(cpp: string): Value {
    const method = (
        name: string,
        parameters: DataType[],
        result?: DataType,
    ): Value => ({
        kind: "data",
        cpp: `(${cpp})->${name}`,
        dataType: {
            kind: "function",
            parameters,
            ...(result ? { result } : {}),
        },
    });
    return {
        kind: "record",
        cpp,
        dataType: { kind: "storage" },
        truthinessCpp: `static_cast<bool>(${cpp})`,
        objectIdentityCpp: `(${cpp}).get()`,
        recordProperties: {
            getItem: method("get_item", [stringType], {
                kind: "optional",
                inner: stringType,
            }),
            setItem: method("set_item", [stringType, stringType]),
            removeItem: method("remove_item", [stringType]),
        },
    };
}
