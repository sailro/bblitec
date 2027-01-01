/**
 * Which objects of a program each of its places may hold: a value flows one
 * way, from where it is made to every place it is given to, and a property is
 * one of the objects its owner's place may hold.
 *
 * The first question finds the flows of the whole program, every object to
 * every place it reaches (an inclusion analysis, `solve`): each object meets
 * a place once, where it goes on to the places that one flows to and meets the
 * reads, the stores and the writes of it. What they add reaches the objects
 * that came before, so the answers are of all the program says.
 */

/** What an object holds as an element, or a collection as a value. */
export const ELEMENTS = "@elements";
/** What it holds under a name only the run knows, which a read of any name may give. */
export const NAMES = "@names";
/** All it holds as an element or under an index: what a read of an index only the run knows gives. */
export const INDEXED = "@indexed";
/** All it holds under a name or as an element: what a read of a key only the run knows gives. */
export const EVERY = "@every";
/** The name a store writes that replaces only numbers it found not finite, whatever their names. */
export const NOT_FINITE = "@notFinite";
/** What begins the name of an element a host writes of what one of its own objects holds; alone, of whichever. */
export const OF_HOST = "@host ";
/** What a promise settles to, a WeakRef holds. */
export const SETTLED = "@value";
/** A map's keys. */
export const KEYS = "@key";
/** What a call gives a function and what it answers: an argument by its index (`argumentKey`), its receiver and its result. */
export const RESULT = "@result";
export const RECEIVER = "@this";
/** What its calls give a function that it answers as it is given it: a read of `RESULT` gives it too, one of `MADE_RESULT` only the rest. */
export const PASSED_ON = "@passed";
export const MADE_RESULT = "@made";

/** The key of a call's argument `index`; with `onwards`, of one that may be any from there on. */
export const argumentKey = (index: number, onwards = false): string =>
    `@${onwards ? "from" : "argument"}${index}`;
const ARGUMENT_KEY = /^@(from|argument)(\d+)$/;

/** The argument a key names. */
export function argumentOf(
    key: string,
): { readonly index: number; readonly onwards: boolean } | undefined {
    const match = ARGUMENT_KEY.exec(key);
    return match
        ? { index: Number(match[2]), onwards: match[1] === "from" }
        : undefined;
}

const isGiven = (key: string): boolean =>
    key === RECEIVER || ARGUMENT_KEY.test(key);
/** Whether a call gives or takes a key, which only a function holds. */
const isOfCall = (key: string): boolean =>
    key === RESULT || key === PASSED_ON || key === MADE_RESULT || isGiven(key);
const isName = (key: string): boolean => !key.startsWith("@");
/** Whether a copy of an object's properties takes a key: a name, a symbol's or one only the run knows. */
const isCopied = (key: string): boolean =>
    isNamed(key) || key === ELEMENTS || key === NAMES;
/** Whether a key is of one name or symbol the program says. */
const isNamed = (key: string): boolean => isName(key) || key.startsWith("@@");
const isIndex = (key: string): boolean => /^\d+$/.test(key);
/** Whether a key is of an element: its index, or whichever. */
export const isElementKey = (key: string): boolean =>
    key === ELEMENTS || key === INDEXED || isIndex(key);
/** What each read of a key only the run knows gathers. */
const GATHERED = new Map<string, (key: string) => boolean>([
    [EVERY, isCopied],
    [INDEXED, (key) => key === ELEMENTS || key === NAMES || isIndex(key)],
]);

/** Whether a copy finds a key by asking what it copies: what a host's object holds, no store tells. */
const isDrawn = (key: string): boolean =>
    GATHERED.has(key) || (isCopied(key) && key !== NAMES);

/** The keys a read of `key` may find its value under. */
function* keysRead(key: string): Generator<string> {
    if (key === MADE_RESULT) {
        yield RESULT;
        return;
    }
    yield key;
    if (key === RESULT) yield PASSED_ON;
    if (!isName(key)) return;
    yield NAMES;
    if (isIndex(key)) yield ELEMENTS;
}

/** What the objects of the engine or the platform hold beside what the program stores in them. */
export interface Host {
    /** What a read of a key gives. */
    readonly gives: (key: string) => Place | undefined;
    /** Where a store of a key goes, for objects sharing what they hold; none where each holds its own. */
    readonly takes?: (key: string) => Place | undefined;
}

/** What a copy holds under the names the type of what it copies hides (`ValueFlows.copy`). */
interface Hidden {
    /** The names it holds none of it under. */
    readonly known: ReadonlySet<string>;
    readonly gives: Host["gives"];
}

/** What is done with each property an object comes to hold. */
interface Visitor {
    readonly keep: (key: string, value: Place) => void;
    readonly hide: (hidden: Hidden) => void;
    readonly draw: (host: Host) => void;
}

/**
 * What an object is, where the source says so: a collection of the library,
 * a value of JSON (a record or an array), or a record, which is none (an
 * object literal, a function, an instance of a class of its own).
 */
export type ObjectKind =
    "Array" | "Map" | "Set" | "WeakMap" | "WeakSet" | "json" | "record";

/** An object the program or its host makes, or the ones one expression makes. */
export class MadeObject {
    /** What it holds, by key. */
    readonly contents = new Map<string, Place>();
    /** What reads the keys it holds nothing under so far. */
    asked: Map<string, Place[]> | undefined;
    /** The keys a store gives it a value under, or a copy of another. */
    kept: Set<string> | undefined;
    /** The names a store writes. */
    written: Set<string> | undefined;
    /** Whether a store may write any name, or code not followed any at any depth. */
    writtenAny = false;
    /** What a function does with what a call gives it: called once for each key of it, with the place of all it is given there. An object with none is no function, and a call of it does nothing. */
    given: ((key: string, value: Place) => void) | undefined;
    visitor: Visitor | undefined;
    copiedTo: Set<MadeObject> | undefined;
    /** The hosts whose objects it copies, at any remove. */
    draws: Set<Host> | undefined;
    hides: Set<Hidden> | undefined;
    /** What reads a name it hides no value under so far. */
    askedHidden: { readonly key: string; readonly to: Place }[] | undefined;

    /** `host`: whose object it is, where not the program's. */
    constructor(
        readonly kind?: ObjectKind,
        readonly host?: Host,
    ) {}

    /** Keeps only what it holds, and what is written of it. */
    settle(): void {
        this.given = this.visitor = undefined;
        this.asked = this.kept = this.copiedTo = this.hides = undefined;
        this.askedHidden = undefined;
    }
}

const NO_OBJECTS: ReadonlySet<MadeObject> = new Set();

/** Whatever may hold an object: a variable, a property, what an expression gives. */
export class Place {
    held: Set<MadeObject> | undefined;
    /** The objects it holds still to meet what is asked of it. */
    arrived: MadeObject[] | undefined;
    to: Set<Place> | undefined;
    asked: Asked | undefined;
    /** The place it is one with, each giving the other all it holds. */
    is?: Place;
    /** Its turn among the places that flow to one another, the first to give first. */
    turn = 0;
    /** The number `unite` last met it under. */
    met = -1;

    /** `admits`: the objects it may hold; any, where absent. */
    constructor(readonly admits?: (object: MadeObject) => boolean) {}

    get holds(): ReadonlySet<MadeObject> {
        return placeOf(this).held ?? NO_OBJECTS;
    }

    /** Keeps only what it holds. */
    settle(): void {
        this.to = this.asked = this.arrived = undefined;
    }
}

/** What is asked of whatever a place holds. */
class Asked {
    /** What reads each key of it. */
    reads: Map<string, Place> | undefined;
    /** What stores in it. */
    stores: { readonly key: string; readonly value: Place }[] | undefined;
    writes: Set<string> | undefined;
    writesAny = false;
    hides: Set<Hidden> | undefined;
    /** The copies it is the source of, and those it takes. */
    copiedTo: MadeObject[] | undefined;
    copiedFrom: MadeObject[] | undefined;
}
/** A set with one more value, made where there is none: most places and objects have nothing of most kinds. */
const withOne = <T>(all: Set<T> | undefined, value: T): Set<T> =>
    (all ?? new Set<T>()).add(value);
const askedOf = (place: Place): Asked => (place.asked ??= new Asked());

/** The place that stands for all a place is one with. */
function placeOf(place: Place): Place {
    let one = place;
    while (one.is) one = one.is;
    for (let each = place; each !== one;) {
        const next = each.is!;
        each.is = one;
        each = next;
    }
    return one;
}

/** The objects that arrive before places giving each other all they hold are looked for, at first. */
const FIRST_UNITED = 1 << 18;

export class ValueFlows {
    /** The places objects arrived at since they were last visited. */
    private waiting: Place[] = [];
    /** The keys objects came to hold a value under, still to be given to their copies. */
    private readonly keeping: { object: MadeObject; key: string }[] = [];
    /** Every place that holds an object. */
    private filled: Place[] = [];
    private arrivals = 0;
    private unitedAt = FIRST_UNITED;
    /** How many numbers `unite` gave. */
    private numbered = 0;
    /** Every place and object made until a question is asked. */
    private made: { readonly places: Place[]; readonly objects: MadeObject[] } =
        { places: [], objects: [] };

    place(admits?: (object: MadeObject) => boolean): Place {
        const place = new Place(admits);
        this.made.places.push(place);
        return place;
    }

    object(kind?: ObjectKind, host?: Host): MadeObject {
        const object = new MadeObject(kind, host);
        this.made.objects.push(object);
        return object;
    }

    /** A place holding `object`. */
    holding(object: MadeObject): Place {
        const place = this.place();
        this.arrive(place, object);
        return place;
    }

    /** What `from` holds, `to` may hold. */
    flow(from: Place | undefined, to: Place | undefined): void {
        if (!from || !to) return;
        const source = placeOf(from);
        const target = placeOf(to);
        if (source === target || source.to?.has(target)) return;
        (source.to ??= new Set()).add(target);
        for (const object of source.holds) this.arrive(target, object);
    }

    /** A place every one of `places` flows to; the only one given itself. */
    either(...places: readonly (Place | undefined)[]): Place | undefined {
        const given = places.filter((place) => place !== undefined);
        if (given.length < 2) return given[0];
        const joined = this.place();
        for (const each of given) this.flow(each, joined);
        return joined;
    }

    /** What the objects of a place hold under a key. */
    read(owner: Place, key: string): Place {
        const place = placeOf(owner);
        const asked = askedOf(place);
        let read = asked.reads?.get(key);
        if (!read) {
            (asked.reads ??= new Map()).set(key, (read = this.place()));
            for (const object of place.holds) this.give(object, key, read);
        }
        return read;
    }

    /** Has the objects of a place hold `value` under a key. */
    store(owner: Place, key: string, value: Place | undefined): void {
        if (!value) return;
        const place = placeOf(owner);
        (askedOf(place).stores ??= []).push({ key, value });
        for (const object of place.holds) this.keep(object, key, value);
    }

    /** Has a store write a name of the objects of a place, or any. */
    write(owner: Place | undefined, name?: string): void {
        if (!owner) return;
        const place = placeOf(owner);
        const asked = askedOf(place);
        if (name === undefined) asked.writesAny = true;
        else asked.writes = withOne(asked.writes, name);
        for (const object of place.holds)
            if (name === undefined) object.writtenAny = true;
            else object.written = withOne(object.written, name);
    }

    /**
     * Gives the objects of a place the properties of another's, through one
     * that holds what they all give. `names`: those the source's type says
     * its objects have, where it says all; what they hold under a name only
     * the run knows is then of one of these, or of one it hides, which none
     * of `after`, the names stored over what the copy gives, is.
     */
    copy(
        from: Place,
        to: Place,
        names?: readonly string[],
        after: readonly string[] = [],
    ): void {
        if (names) {
            const known = new Set([...names, ...after]);
            // An element is of an index, which a read of another name never gives.
            const unnamed = this.place();
            const unsaid = this.place();
            this.flow(unnamed, unsaid);
            const hide = (hidden: Hidden): void => {
                const target = placeOf(to);
                const asked = askedOf(target);
                asked.hides = withOne(asked.hides, hidden);
                for (const object of target.holds) this.hide(object, hidden);
            };
            hide({
                known,
                gives: (key) =>
                    isName(key) && !isIndex(key) ? unnamed : unsaid,
            });
            this.visit(from, {
                keep: (key, value) =>
                    isNamed(key)
                        ? this.store(to, key, value)
                        : this.flow(value, key === NAMES ? unnamed : unsaid),
                hide,
                draw: ({ gives }) => hide({ known, gives }),
            });
            for (const name of names)
                this.store(to, name, this.read(from, name));
            return;
        }
        const between = this.object();
        const source = placeOf(from);
        const target = placeOf(to);
        (askedOf(source).copiedTo ??= []).push(between);
        (askedOf(target).copiedFrom ??= []).push(between);
        for (const object of source.holds) this.link(object, between);
        for (const object of target.holds) this.link(between, object);
    }

    /** Has `visit` meet every property of the objects of a place: once for each name, and once with none for those whose names only the run knows. */
    each(
        owner: Place,
        visit: (name: string | undefined, value: Place) => void,
    ): void {
        const unnamed = ({ gives }: Pick<Host, "gives">): void => {
            const value = gives(EVERY);
            if (value) visit(undefined, value);
        };
        this.visit(owner, {
            keep: (key, value) => visit(isNamed(key) ? key : undefined, value),
            hide: unnamed,
            draw: unnamed,
        });
    }

    private visit(owner: Place, visitor: Visitor): void {
        const all = this.object();
        all.visitor = visitor;
        this.copy(owner, this.holding(all));
    }

    /** What an object holds under a key. */
    content(object: MadeObject, key: string): Place {
        const { contents } = object;
        const known = contents.get(key);
        if (known) return known;
        const place = this.place();
        contents.set(key, place);
        for (const reader of object.asked?.get(key) ?? [])
            this.flow(place, reader);
        object.asked?.delete(key);
        const gathers = GATHERED.get(key);
        if (gathers) {
            for (const [name, held] of contents)
                if (gathers(name)) this.flow(held, place);
        } else
            for (const [reader, takes] of GATHERED)
                if (
                    takes(key) &&
                    (contents.has(reader) || object.asked?.has(reader))
                )
                    this.flow(place, this.content(object, reader));
        if (isGiven(key)) object.given?.(key, place);
        if (isDrawn(key))
            for (const host of object.draws ?? [])
                this.flow(host.gives(key), place);
        return place;
    }

    /** What an object holds under a key its declaration gives it, which a copy of it takes. */
    declared(object: MadeObject, key: string): Place {
        this.keep(object, key, undefined);
        return this.content(object, key);
    }

    /** Gives one object the properties of another. */
    link(from: MadeObject, to: MadeObject): void {
        if (from === to || from.copiedTo?.has(to)) return;
        from.copiedTo = withOne(from.copiedTo, to);
        for (const key of [...(from.kept ?? [])])
            this.keep(to, key, this.content(from, key));
        for (const hidden of from.hides ?? []) this.hide(to, hidden);
        if (from.host) this.draw(to, from.host);
        for (const host of [...(from.draws ?? [])]) this.draw(to, host);
    }

    /** Everything a place may hold. */
    everyObject(place: Place): ReadonlySet<MadeObject> {
        this.answer();
        return place.holds;
    }

    /**
     * Everything a read of a key of an object may give, of what its type
     * declares: the literal generation reads there is one of these.
     */
    everyContent(object: MadeObject, key: string): ReadonlySet<MadeObject> {
        this.answer();
        const gathers = GATHERED.get(key);
        const places = [object.host, ...(object.draws ?? [])].map((host) =>
            host?.gives(key),
        );
        for (const each of gathers
            ? [...object.contents.keys()].filter(gathers)
            : keysRead(key))
            places.push(object.contents.get(each));
        this.answer();
        return new Set(places.flatMap((place) => [...(place?.holds ?? [])]));
    }

    /** Whether a store may write a name of an object, or any where none is given: a name of `NOT_FINITE` is one of its own. */
    isWritten(object: MadeObject, name?: string): boolean {
        this.answer();
        const { written, writtenAny } = object;
        return (
            writtenAny ||
            (written !== undefined &&
                (name === undefined
                    ? written.size > Number(written.has(NOT_FINITE))
                    : [name, OF_HOST + name, OF_HOST].some((each) =>
                          written.has(each),
                      )))
        );
    }

    /** Whether a store writes an object other than a host's to what one of its own objects holds. */
    isWrittenApart(object: MadeObject): boolean {
        this.answer();
        return (
            object.writtenAny ||
            [...(object.written ?? [])].some(
                (name) => !name.startsWith(OF_HOST),
            )
        );
    }

    /** Has `to` give what an object holds under a key. */
    private give(object: MadeObject, key: string, to: Place): void {
        if (isOfCall(key) && !object.given) return;
        this.flow(object.host?.gives(key), to);
        if (isName(key) || key === NAMES || GATHERED.has(key)) {
            (object.askedHidden ??= []).push({ key, to });
            for (const hidden of object.hides ?? [])
                this.giveHidden(hidden, key, to);
        }
        if (key === NAMES)
            for (const host of [object.host, ...(object.draws ?? [])])
                this.flow(host?.gives(EVERY), to);
        for (const each of keysRead(key)) {
            const gathers = GATHERED.get(each);
            if (
                object.contents.has(each) ||
                isGiven(each) ||
                object.draws !== undefined ||
                (gathers && [...object.contents.keys()].some(gathers))
            )
                this.flow(this.content(object, each), to);
            else {
                const readers = object.asked?.get(each);
                if (readers) readers.push(to);
                else (object.asked ??= new Map()).set(each, [to]);
            }
        }
    }

    /** Has an object hold a value under a key, as does every copy of it. */
    private keep(
        object: MadeObject,
        key: string,
        value: Place | undefined,
    ): void {
        if (isOfCall(key) && !object.given) return;
        const shared = object.host?.takes?.(key);
        if (shared) return this.flow(value, shared);
        this.flow(value, this.content(object, key));
        if (!isCopied(key) || object.kept?.has(key)) return;
        object.kept = withOne(object.kept, key);
        object.visitor?.keep(key, this.content(object, key));
        this.keeping.push({ object, key });
    }

    /** Has an object, and every copy of it, hold what a type hides. */
    private hide(object: MadeObject, hidden: Hidden): void {
        if (object.hides?.has(hidden)) return;
        object.hides = withOne(object.hides, hidden);
        object.visitor?.hide(hidden);
        for (const { key, to } of [...(object.askedHidden ?? [])])
            this.giveHidden(hidden, key, to);
        for (const copy of [...(object.copiedTo ?? [])])
            this.hide(copy, hidden);
    }

    private giveHidden({ known, gives }: Hidden, key: string, to: Place): void {
        if (!known.has(key)) this.flow(gives(key === NAMES ? EVERY : key), to);
    }

    /** Has an object hold, under each key asked of it, what a host gives there. */
    private draw(object: MadeObject, host: Host): void {
        // What shares its contents holds already all its host gives.
        if (object.host?.takes || object.draws?.has(host)) return;
        object.draws = withOne(object.draws, host);
        object.visitor?.draw(host);
        for (const key of [
            ...object.contents.keys(),
            ...(object.asked?.keys() ?? []),
        ])
            if (isDrawn(key))
                this.flow(host.gives(key), this.content(object, key));
        for (const copy of [...(object.copiedTo ?? [])]) this.draw(copy, host);
    }

    private arrive(place: Place, object: MadeObject): void {
        if (place.held?.has(object) || place.admits?.(object) === false) return;
        if (place.held) place.held.add(object);
        else {
            place.held = new Set([object]);
            this.filled.push(place);
        }
        this.arrivals++;
        if (place.arrived) place.arrived.push(object);
        else {
            place.arrived = [object];
            this.waiting.push(place);
        }
    }

    /** Finds the flows, and lets go of all that only finding them takes: a program is analyzed long after with what is left. */
    private answer(): void {
        this.solve();
        const { places, objects } = this.made;
        if (places.length === 0) return;
        // What a host gives under a key asked for later has flows of its own.
        const hosts = new Set<Host>();
        for (const { host } of objects) {
            if (!host || hosts.has(host)) continue;
            hosts.add(host);
            host.gives(EVERY);
            this.solve();
        }
        this.made = { places: [], objects: [] };
        this.filled = [];
        for (const place of places) place.settle();
        for (const object of objects) object.settle();
    }

    /** Has every object meet every place it reaches, and every copy take what it copies. */
    private solve(): void {
        while (this.waiting.length > 0 || this.keeping.length > 0) {
            for (let kept = this.keeping.pop(); kept; kept = this.keeping.pop())
                for (const copy of kept.object.copiedTo ?? [])
                    this.keep(
                        copy,
                        kept.key,
                        this.content(kept.object, kept.key),
                    );
            if (this.arrivals > this.unitedAt) {
                this.unite();
                this.unitedAt = this.arrivals * 2;
            }
            const places = this.waiting;
            this.waiting = [];
            places.sort((one, other) => one.turn - other.turn);
            for (const waiting of places) {
                const place = placeOf(waiting);
                const { arrived } = place;
                if (!arrived) continue;
                place.arrived = undefined;
                for (const to of place.to ?? []) {
                    const target = placeOf(to);
                    if (target !== place)
                        for (const object of arrived)
                            this.arrive(target, object);
                }
                if (place.asked) this.meet(place.asked, arrived);
            }
        }
    }

    /** What the objects that arrived at a place do there. */
    private meet(asked: Asked, objects: readonly MadeObject[]): void {
        for (const object of objects) {
            if (asked.writesAny) object.writtenAny = true;
            for (const name of asked.writes ?? [])
                object.written = withOne(object.written, name);
            for (const hidden of asked.hides ?? []) this.hide(object, hidden);
        }
        // What an object gives here may ask more of the place itself, of every object it then holds.
        for (const [key, read] of [...(asked.reads ?? [])])
            for (const object of objects) this.give(object, key, read);
        for (const { key, value } of [...(asked.stores ?? [])])
            for (const object of objects) this.keep(object, key, value);
        for (const copy of [...(asked.copiedTo ?? [])])
            for (const object of objects) this.link(object, copy);
        for (const from of [...(asked.copiedFrom ?? [])])
            for (const object of objects) this.link(from, object);
    }

    /**
     * Makes one place of those that give each other all they hold (the
     * strongly connected components of the flows, by Tarjan's algorithm),
     * and gives each its turn, before the ones it flows to.
     */
    private unite(): void {
        const first = this.numbered;
        // By a place's number, from `first` on.
        const lowest: number[] = [];
        const open: Place[] = [];
        const isOpen: boolean[] = [];
        const groups: Place[][] = [];
        const targets = (place: Place): Iterator<Place> =>
            (place.admits ? [] : (place.to ?? []))[Symbol.iterator]();
        this.filled = this.filled.filter((place) => !place.is);
        for (const root of this.filled) {
            if (root.met >= first) continue;
            const path: {
                place: Place;
                number: number;
                to: Iterator<Place>;
            }[] = [];
            const enter = (place: Place): void => {
                const number = this.numbered - first;
                place.met = this.numbered++;
                lowest[number] = number;
                isOpen[number] = true;
                open.push(place);
                path.push({ place, number, to: targets(place) });
            };
            enter(root);
            for (let at = path.at(-1); at; at = path.at(-1)) {
                const next = at.to.next();
                if (!next.done) {
                    const target = placeOf(next.value);
                    if (target.admits || !target.held) continue;
                    const met = target.met - first;
                    if (met < 0) enter(target);
                    else if (isOpen[met])
                        lowest[at.number] = Math.min(lowest[at.number]!, met);
                    continue;
                }
                path.pop();
                const above = path.at(-1);
                if (above)
                    lowest[above.number] = Math.min(
                        lowest[above.number]!,
                        lowest[at.number]!,
                    );
                if (lowest[at.number] !== at.number) continue;
                const group: Place[] = [];
                while (isOpen[at.number]) {
                    const place = open.pop()!;
                    isOpen[place.met - first] = false;
                    place.turn = -groups.length;
                    group.push(place);
                }
                groups.push(group);
            }
        }
        for (const [one, ...others] of groups)
            for (const other of others)
                this.join(placeOf(other), placeOf(one!));
    }

    /** Makes a place one with another. */
    private join(place: Place, one: Place): void {
        if (place === one) return;
        const { held, to, asked, arrived } = place;
        // What was asked of each is still to be asked of what the other alone held.
        const met = new Set(held);
        for (const object of arrived ?? []) met.delete(object);
        const unmet = [...one.holds].filter((object) => !met.has(object));
        place.is = one;
        place.held = place.to = place.asked = place.arrived = undefined;
        for (const object of held ?? []) this.arrive(one, object);
        for (const each of to ?? []) this.flow(one, each);
        if (!asked) return;
        const all = askedOf(one);
        if (asked.writesAny) all.writesAny = true;
        for (const name of asked.writes ?? [])
            all.writes = withOne(all.writes, name);
        for (const hidden of asked.hides ?? [])
            all.hides = withOne(all.hides, hidden);
        if (asked.stores) (all.stores ??= []).push(...asked.stores);
        if (asked.copiedTo) (all.copiedTo ??= []).push(...asked.copiedTo);
        if (asked.copiedFrom) (all.copiedFrom ??= []).push(...asked.copiedFrom);
        const twice: [Place, Place][] = [];
        for (const [key, read] of asked.reads ?? []) {
            const same = all.reads?.get(key);
            if (same) twice.push([read, same]);
            else (all.reads ??= new Map()).set(key, read);
        }
        this.meet(asked, unmet);
        for (const [read, same] of twice)
            this.join(placeOf(read), placeOf(same));
    }
}
