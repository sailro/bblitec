/**
 * Which objects of a program each of its places may hold, answered for the
 * objects and the places asked for alone: a value flows one way, from where
 * it is made to every place it is given to, and a property is one of the
 * objects its owner's place may hold.
 *
 * An object is `followed` once every place holding it is asked for, a place
 * `wanted` once everything it holds is. Each asks for what it depends on:
 * a place, for those flowing to it; a followed object stored in a property,
 * for the owners of that property and, then, for the readers of theirs.
 *
 * What a question found serves the next ones. One reaching most of a large
 * program is given up (`SPARE_VISITS`): it leaves no trace but the object or
 * the place it was about, and gives up with it any other that comes to depend
 * on it.
 */

/**
 * How many times the questions a program has given up may have had an object
 * meet a place. Each question may take a quarter of what is left of them, and
 * at least `LEAST_VISITS`; `BBLITE_LITERAL_VISITS` sets another number.
 */
const SPARE_VISITS = 3_000_000;
const LEAST_VISITS = 20_000;
/** How many changes a question may make, whatever its visits: each is held to be taken back, and an array holds some 100 million at most. */
const MOST_CHANGES = 2 ** 25;

/** What an object holds as an element, or a collection as a value. */
export const ELEMENTS = "@elements";
/** What it holds under a name only the run knows, which a read of any name may give. */
export const NAMES = "@names";
/** All it holds as an element or under an index: what a read of an index only the run knows gives. */
export const INDEXED = "@indexed";
/** All it holds under a name or as an element: what a read of a key only the run knows gives. */
export const EVERY = "@every";
/** What a call gives a function and what it answers: an argument by its index (`argumentKey`), its receiver and its result. */
export const RESULT = "@result";
export const RECEIVER = "@this";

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
const isName = (key: string): boolean => !key.startsWith("@");
/** Whether a copy of an object's properties takes a key: a name, a symbol's or one only the run knows. */
const isCopied = (key: string): boolean =>
    isName(key) || key.startsWith("@@") || key === ELEMENTS || key === NAMES;
const isIndex = (key: string): boolean => /^\d+$/.test(key);
/** What each read of a key only the run knows gathers. */
const GATHERED = new Map<string, (key: string) => boolean>([
    [EVERY, isCopied],
    [INDEXED, (key) => key === ELEMENTS || key === NAMES || isIndex(key)],
]);

/** An object the program or its host makes, or the ones one expression makes. */
export interface MadeObject {
    /** What it holds, by key. */
    readonly contents: Map<string, Place>;
    /** What a question reads each key of it into (`everyContent`). */
    readonly read: Map<string, Place>;
    /** The keys a store gives it a value under, or a copy of another. */
    readonly kept: Set<string>;
    /** The places found to hold it. */
    readonly places: Set<Place>;
    /** Whether `places` is every place that may. */
    followed: boolean;
    /** Whether what it holds was asked for, and so every store in what it copies. */
    filled: boolean;
    /** The names a store writes. */
    readonly written: Set<string>;
    /** Whether a store may write any name, or code not followed any at any depth. */
    writtenAny: boolean;
    /** What a function does with what a call gives it (`givenBy`), by `flow`, `store` and `content` alone: a question given up takes these back. */
    given?: (key: string, value: Place) => void;
    /** The objects a call of which calls this one. */
    readonly calledAs: MadeObject[];
    readonly copiedTo: Copied[];
    readonly copiedFrom: MadeObject[];
}

interface Copied {
    readonly object: MadeObject;
    readonly taking: Taking;
}

/** Which names a copy takes; any, where absent. */
export type CopiedNames = (name: string) => boolean;

/** What a copy takes of an object: its properties, or what each holds under a key. */
interface Taking {
    readonly named?: CopiedNames | undefined;
    readonly of?: string;
}
const WHOLE: Taking = {};

/** Whatever may hold an object: a variable, a property, what an expression gives. */
export interface Place {
    readonly from: Set<Place>;
    readonly to: Set<Place>;
    readonly holds: Set<MadeObject>;
    /** Whether `holds` is everything it may. */
    wanted: boolean;
    /** Whether it holds a followed object. */
    carries: boolean;
    /** The object it is a property of, and its key. */
    readonly owner?: { readonly object: MadeObject; readonly key: string };
    /** The functions whose calls give it a value (`given`). */
    readonly givenBy: MadeObject[];
    /** What reads each key of what it holds. */
    readonly reads: Map<string, Place>;
    /** What it is a read of. */
    readonly readFrom: { readonly owner: Place; readonly key: string }[];
    /** What stores in what it holds. */
    readonly stores: { readonly key: string; readonly value: Place }[];
    /** What it is stored in. */
    readonly storedIn: { readonly owner: Place; readonly key: string }[];
    readonly writes: Set<string>;
    writesAny: boolean;
    /** The functions calling what it holds. */
    readonly callers: MadeObject[];
    readonly copies: Copy[];
}

interface Copy {
    readonly from: Place;
    readonly to: Place;
    readonly taking: Taking;
}

/** What a question changed, to be taken back: the keys it gave sets and maps, by far the most, and the rest. */
interface Changes {
    readonly holders: { delete(key: unknown): boolean }[];
    readonly keys: unknown[];
    readonly others: (() => void)[];
}

export class ValueFlows {
    private readonly wanting: Place[] = [];
    private readonly following: MadeObject[] = [];
    private readonly arrivals: [Place, MadeObject][] = [];
    /** Whether objects met their places: until then each has an arrival to come. */
    private solving = false;
    /** What the question being answered changed. */
    private changes: Changes | undefined;
    /** What the questions given up were about. */
    private readonly givenUp = new Set<Place | MadeObject>();
    /** Whether the question being answered depends on one of them. */
    private hopeless = false;
    /** What is left of `SPARE_VISITS`. */
    private spare = Number(process.env.BBLITE_LITERAL_VISITS ?? SPARE_VISITS);
    /** Those of the last question. */
    private visits = 0;
    private readonly least = Math.min(LEAST_VISITS, this.spare);

    constructor(private readonly mostChanges = MOST_CHANGES) {}

    place(owner?: Place["owner"]): Place {
        return {
            from: new Set(),
            to: new Set(),
            holds: new Set(),
            wanted: false,
            carries: false,
            ...(owner && { owner }),
            reads: new Map(),
            readFrom: [],
            stores: [],
            storedIn: [],
            writes: new Set(),
            writesAny: false,
            givenBy: [],
            callers: [],
            copies: [],
        };
    }

    object(): MadeObject {
        return {
            contents: new Map(),
            read: new Map(),
            kept: new Set(),
            places: new Set(),
            followed: false,
            filled: false,
            written: new Set(),
            writtenAny: false,
            calledAs: [],
            copiedTo: [],
            copiedFrom: [],
        };
    }

    /** A place holding `object`. */
    holding(object: MadeObject): Place {
        const place = this.place();
        this.arrive(place, object);
        return place;
    }

    /** What `from` holds, `to` may hold. */
    flow(from: Place | undefined, to: Place | undefined): void {
        if (!from || !to || from === to || from.to.has(to)) return;
        this.add(from.to, to);
        this.add(to.from, from);
        if (to.wanted) this.want(from);
        for (const object of from.holds)
            if (object.followed || to.wanted) this.arrive(to, object);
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
        let read = owner.reads.get(key);
        if (!read) {
            this.put(owner.reads, key, (read = this.place()));
            read.readFrom.push({ owner, key });
            this.revisit(owner);
        }
        return read;
    }

    /** Has the objects of a place hold `value` under a key. */
    store(owner: Place, key: string, value: Place | undefined): void {
        if (!value) return;
        this.push(owner.stores, { key, value });
        this.push(value.storedIn, { owner, key });
        if (value.carries) this.want(owner);
        this.revisit(owner);
    }

    /** Has a store write a name of the objects of a place, or any. */
    write(owner: Place | undefined, name?: string): void {
        if (!owner) return;
        if (name === undefined) owner.writesAny = true;
        else owner.writes.add(name);
        this.revisit(owner);
    }

    /** Gives the objects of a place the properties of another's. */
    copy(from: Place, to: Place, taking: Taking = WHOLE): void {
        const copy = { from, to, taking };
        from.copies.push(copy);
        to.copies.push(copy);
        this.revisit(from);
        this.revisit(to);
    }

    /** Has what a call gives the functions `caller` stands for reach those of `callee`. */
    calls(callee: Place, caller: MadeObject): void {
        callee.callers.push(caller);
        this.revisit(callee);
    }

    /** What an object holds under a key. */
    content(object: MadeObject, key: string): Place {
        const known = object.contents.get(key);
        if (known) return known;
        const place = this.place({ object, key });
        this.put(object.contents, key, place);
        const { contents } = object;
        const gathers = GATHERED.get(key);
        if (gathers) {
            for (const [name, held] of contents)
                if (gathers(name)) this.flow(held, place);
        } else
            for (const [reader, takes] of GATHERED)
                if (takes(key)) this.flow(place, contents.get(reader));
        if (isGiven(key)) object.given?.(key, place);
        return place;
    }

    /** What an object holds under a key its declaration gives it, which a copy of it takes. */
    declared(object: MadeObject, key: string): Place {
        this.keep(object, key, undefined);
        return this.content(object, key);
    }

    /** The keys a read of `key` may find its value under. */
    private *keysRead(key: string): Generator<string> {
        yield key;
        if (!isName(key)) return;
        yield NAMES;
        if (isIndex(key)) yield ELEMENTS;
    }

    /** Has `to` give what an object holds under a key. */
    private give(object: MadeObject, key: string, to: Place): void {
        for (const each of this.keysRead(key))
            this.flow(this.content(object, each), to);
    }

    /** Has an object hold a value under a key, as does every copy of it. */
    private keep(
        object: MadeObject,
        key: string,
        value: Place | undefined,
    ): void {
        this.flow(value, this.content(object, key));
        if (!isCopied(key) || object.kept.has(key)) return;
        this.add(object.kept, key);
        for (const { object: to, taking } of object.copiedTo)
            this.copyKey(object, to, key, taking);
    }

    private copyKey(
        from: MadeObject,
        to: MadeObject,
        key: string,
        taking: Taking,
    ): void {
        const { named, of } = taking;
        if (named && isName(key) && !named(key)) return;
        const held = this.content(from, key);
        this.keep(to, key, of === undefined ? held : this.read(held, of));
    }

    /** Gives one object the properties of another. */
    link(from: MadeObject, to: MadeObject, taking: Taking = WHOLE): void {
        if (
            from === to ||
            from.copiedTo.some(
                (known) => known.object === to && known.taking === taking,
            )
        )
            return;
        this.push(from.copiedTo, { object: to, taking });
        this.push(to.copiedFrom, from);
        if (to.filled) this.fill(from);
        for (const key of [...from.kept]) this.copyKey(from, to, key, taking);
    }

    /** Everything a place may hold; undefined where the question is given up. */
    everyObject(place: Place): ReadonlySet<MadeObject> | undefined {
        return this.answers(place, () => this.want(place))
            ? place.holds
            : undefined;
    }

    /** Everything a read of a key of an object may give, as `everyObject`. */
    everyContent(
        object: MadeObject,
        key: string,
    ): ReadonlySet<MadeObject> | undefined {
        const known = object.read.get(key);
        if (known) return this.everyObject(known);
        return this.answers(undefined, () => {
            const read = this.place();
            this.put(object.read, key, read);
            this.give(object, key, read);
            this.want(read);
        })
            ? object.read.get(key)!.holds
            : undefined;
    }

    /** Finds every place that may hold an object, and so every store that writes it; false where the question is given up. */
    everyPlace(object: MadeObject): boolean {
        return this.answers(object, () => this.follow(object));
    }

    private answers(
        about: Place | MadeObject | undefined,
        ask: () => void,
    ): boolean {
        if (about && this.givenUp.has(about)) return false;
        // The first question comes once every flow of the program is told.
        if (!this.solving) this.solve(Infinity);
        const changes: Changes = { holders: [], keys: [], others: [] };
        this.changes = changes;
        ask();
        const visits = Math.max(this.least, this.spare / 4);
        const answered = this.solve(visits);
        this.changes = undefined;
        if (answered) return true;
        this.spare = Math.max(0, this.spare - this.visits);
        for (const [index, holder] of changes.holders.entries())
            holder.delete(changes.keys[index]);
        for (const back of changes.others) back();
        this.hopeless = false;
        this.wanting.length = 0;
        this.following.length = 0;
        this.arrivals.length = 0;
        if (about) this.givenUp.add(about);
        return false;
    }

    private add<T>(set: Set<T>, value: T): void {
        if (set.has(value)) return;
        set.add(value);
        this.gave(set, value);
    }

    private push<T>(list: T[], value: T): void {
        list.push(value);
        this.changes?.others.push(() => list.pop());
    }

    private put<T>(map: Map<string, T>, key: string, value: T): void {
        map.set(key, value);
        this.gave(map, key);
    }

    private gave(holder: Changes["holders"][number], key: unknown): void {
        this.changes?.holders.push(holder);
        this.changes?.keys.push(key);
    }

    private want(place: Place): void {
        if (place.wanted) return;
        if (this.givenUp.has(place)) this.hopeless = true;
        place.wanted = true;
        this.changes?.others.push(() => (place.wanted = false));
        this.wanting.push(place);
    }

    private follow(object: MadeObject): void {
        if (object.followed) return;
        if (this.givenUp.has(object)) this.hopeless = true;
        object.followed = true;
        this.changes?.others.push(() => (object.followed = false));
        this.following.push(object);
    }

    /** Asks for every store that gives an object a value, or one it copies. */
    private fill(object: MadeObject): void {
        if (object.filled) return;
        object.filled = true;
        this.changes?.others.push(() => (object.filled = false));
        this.follow(object);
        for (const from of object.copiedFrom) this.fill(from);
    }

    private arrive(place: Place, object: MadeObject): void {
        if (place.holds.has(object)) return;
        this.add(place.holds, object);
        this.add(object.places, place);
        this.arrivals.push([place, object]);
    }

    /** Has the objects of a place meet what was asked of it since. */
    private revisit(place: Place): void {
        if (!this.solving) return;
        for (const object of place.holds) this.arrivals.push([place, object]);
    }

    /** Whether everything asked for was found within a number of visits, counted in `visits`, and `mostChanges`. */
    private solve(visits: number): boolean {
        this.solving = true;
        for (this.visits = 0; !this.hopeless && this.visits <= visits;) {
            if (
                Math.max(
                    this.arrivals.length,
                    this.changes?.holders.length ?? 0,
                ) > this.mostChanges
            )
                return false;
            const arrival = this.arrivals.pop();
            if (arrival) {
                this.visits++;
                this.visit(...arrival);
                continue;
            }
            const object = this.following.pop();
            if (object) {
                this.visits += object.places.size;
                for (const place of [...object.places])
                    this.visit(place, object);
                for (const each of object.calledAs) this.follow(each);
                continue;
            }
            const place = this.wanting.pop();
            if (!place) return true;
            this.ask(place);
        }
        return false;
    }

    /** Asks for what a wanted place holds the objects of. */
    private ask(place: Place): void {
        for (const from of [...place.from]) {
            this.want(from);
            for (const object of [...from.holds]) this.arrive(place, object);
        }
        for (const { owner, key } of place.readFrom) {
            this.want(owner);
            for (const object of [...owner.holds])
                this.give(object, key, place);
        }
        // Its stores are where its owner is, but for a result, its function's own.
        if (place.owner && place.owner.key !== RESULT)
            this.fill(place.owner.object);
        for (const callee of place.givenBy) this.follow(callee);
    }

    /** What an object does at a place holding it. */
    private visit(place: Place, object: MadeObject): void {
        const { followed } = object;
        for (const to of [...place.to])
            if (followed || to.wanted) this.arrive(to, object);
        if (followed && !place.carries) {
            place.carries = true;
            this.changes?.others.push(() => (place.carries = false));
            for (const { owner, key } of place.storedIn) {
                this.want(owner);
                for (const held of [...owner.holds])
                    this.keep(held, key, place);
            }
            // Its readers are where its owner is, but for an argument, its function's own.
            if (place.owner && !isGiven(place.owner.key))
                this.follow(place.owner.object);
        }
        if (place.writesAny && !object.writtenAny) {
            object.writtenAny = true;
            this.changes?.others.push(() => (object.writtenAny = false));
        }
        for (const name of place.writes) this.add(object.written, name);
        for (const [key, read] of place.reads)
            if (followed || read.wanted) this.give(object, key, read);
        for (const { key, value } of place.stores)
            if (followed || value.carries) this.keep(object, key, value);
        if (followed) for (const caller of place.callers) this.follow(caller);
        for (const { from, to, taking } of place.copies) {
            const other = place === from ? to : from;
            if (followed) this.want(other);
            for (const held of [...other.holds])
                if (followed || held.followed)
                    if (place === from) this.link(object, held, taking);
                    else this.link(held, object, taking);
        }
    }
}
