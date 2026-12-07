/**
 * A compiler record or array about to be written in place. Compiler state
 * types are readonly so every in-place write names this.
 */
export function writable<T extends object>(target: T): Mutable<T> {
    return target as Mutable<T>;
}

/** The writable view `writable()` returns. */
export type Mutable<T> =
    T extends ReadonlyArray<infer E> ? E[] : { -readonly [K in keyof T]: T[K] };
