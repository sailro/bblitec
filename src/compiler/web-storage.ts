/** The reached Web Storage methods, each with the area's native operation. */
export const STORAGE_METHODS: ReadonlyMap<string, string> = new Map([
    ["getItem", "get_item"],
    ["setItem", "set_item"],
    ["removeItem", "remove_item"],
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
