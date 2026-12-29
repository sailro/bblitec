/**
 * `scene -- emission <generated> --previous <generated>`: what the C++ of a
 * program does more or less often than an earlier generation of it: each
 * runtime helper it names, its lambdas, the temporaries it copies and the
 * captures a call copies. The images of a scene do not show such a change,
 * and its cost only shows in a program the CPU limits.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** The end of the bracket opened just before `from`, one past its close. */
function pastClose(
    text: string,
    from: number,
    open: string,
    close: string,
): number {
    let depth = 1;
    let at = from;
    for (; at < text.length && depth > 0; at++) {
        if (text[at] === open) depth++;
        else if (text[at] === close && text[at - 1] !== "-") depth--;
    }
    return at;
}

/** The captures (`closure.cN`) `cpp` copies into a temporary of their type. */
function copiedCaptures(cpp: string): number {
    const type = /\b(?:env_\d+(?=\()|std::string(?=\()|bbl::js::\w+<)/g;
    let copies = 0;
    for (let match = type.exec(cpp); match; match = type.exec(cpp)) {
        const after = match[0].endsWith("<")
            ? pastClose(cpp, type.lastIndex, "<", ">")
            : type.lastIndex;
        if (cpp[after] !== "(") continue;
        const end = pastClose(cpp, after + 1, "(", ")");
        if (/^[^\s,{}]*\.c\d+$/.test(cpp.slice(after + 1, end - 1))) copies++;
    }
    return copies;
}

/** How often `cpp` holds each construct the report compares. */
export function emittedConstructs(cpp: string): Map<string, number> {
    const counts = new Map<string, number>();
    const add = (construct: string, count = 1): void => {
        if (count > 0)
            counts.set(construct, (counts.get(construct) ?? 0) + count);
    };
    for (const [, helper] of cpp.matchAll(
        /\b((?:bbl|std)::[\w:]*\w)(?=[<({])/g,
    ))
        add(helper!);
    add("[&] lambda", cpp.split("[&]").length - 1);
    add("temporary by value", [...cpp.matchAll(/\bauto t\d[\d_]* = /g)].length);
    add("copied capture", copiedCaptures(cpp));
    return counts;
}

function programConstructs(directory: string): Map<string, number> {
    if (!existsSync(directory))
        throw new Error(`emission: no generated program at ${directory}.`);
    const total = new Map<string, number>();
    for (const file of readdirSync(directory, {
        recursive: true,
        encoding: "utf8",
    })) {
        if (!/\.(?:cpp|hpp)$/.test(file)) continue;
        const cpp = readFileSync(join(directory, file), "utf8");
        for (const [construct, count] of emittedConstructs(cpp))
            total.set(construct, (total.get(construct) ?? 0) + count);
    }
    if (total.size === 0)
        throw new Error(`emission: ${directory} holds no generated C++.`);
    return total;
}

/** One line per construct whose count changed, the largest growth first. */
export function emissionReport(previous: string, current: string): string[] {
    const before = programConstructs(previous);
    const after = programConstructs(current);
    return [...new Set([...before.keys(), ...after.keys()])]
        .map((construct) => ({
            construct,
            from: before.get(construct) ?? 0,
            to: after.get(construct) ?? 0,
        }))
        .filter(({ from, to }) => from !== to)
        .sort(
            (left, right) =>
                right.to - right.from - (left.to - left.from) ||
                left.construct.localeCompare(right.construct),
        )
        .map(
            ({ construct, from, to }) =>
                `${(to > from ? "+" : "") + String(to - from)}\t${from} -> ${to}\t${construct}`,
        );
}
