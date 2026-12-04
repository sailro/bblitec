import ts from "typescript";
import { type InstantiatedRecord, type RecordJoin } from "./record-components.js";
import type { DataType } from "./data-types/model.js";

/** The source type and generic environment that produced a native record. */
export interface NativeRecordStorageDemand {
    identity: ts.Symbol | ts.Type | string;
    /** Stable identity when a generic source is mapped under concrete arguments. */
    instantiation?: InstantiatedRecord;
    type: ts.Type;
    node: ts.Node;
    frames: readonly ReadonlyMap<ts.Symbol, ts.Type>[];
    /** Mapped where the record is stored, its declared functions too (`fromStoredTsType`). */
    stored?: true;
    /** Mapped where `unknown` values are stored as JSON (`withDynamicJsonTypes`). */
    dynamicJsonStorage?: true;
    /** Every field must retain a receiver-aware accessor slot. */
    proxy?: true;
    /** An actual Proxy forwards the record's methods through another receiver. */
    proxyTarget?: true;
    /**
     * Records of this type are parsed documents the program reads as it:
     * every value of the type is stored as a document, which keeps the
     * object's own fields and identity.
     */
    document?: true;
    /**
     * Properties of this record type whose values documents share with
     * records of another type (`requireSharedValueViews`): each is stored as
     * a document while the record's own other fields stay native.
     */
    documentFields?: readonly string[];
    /** A plain fixed record stored as a homogeneous open scalar dictionary. */
    dictionary?: "string" | "number" | "boolean";
    /** An open scalar dictionary retains undefined-valued own entries through document views. */
    documentDictionary?: true;
    /** One retained record cannot change its dictionary value representation. */
    dictionaryConflict?: true;
    /** A structural interface retains the native owner whose checked type supplies it. */
    native?: {
        readonly type: ts.Type;
        readonly node: ts.Node;
        readonly storage: DataType;
    };
    /**
     * A record type whose records are this class's instances, which have
     * every property it declares: each is stored as the instance.
     */
    classView?: ts.ClassLikeDeclaration;
    /**
     * A record type that class instances and other objects (a literal, a
     * second class's instances) both produce, where a copy could be told
     * apart: each instance it holds is stored as that instance's one view,
     * whose properties read and write the instance (`instance_view`).
     */
    instanceViews?: true;
    /**
     * Distinct checked native owners cannot overwrite one structural demand:
     * the storage each demanded, and where.
     */
    nativeConflict?: readonly [RecordStorageSite, RecordStorageSite];
    /** A function can enter this callable record before any named property is installed. */
    bareCallable?: true;
    /**
     * Record types a record was stored as where a copy could be told apart:
     * each joins its source's record component (`record-components.ts`), so
     * one object keeps one identity under both. A join names its own
     * source, which replays merging demands of one struct keep.
     */
    joins?: readonly RecordJoin[];
    /**
     * Properties a record converted into this type defines with accessors (a
     * class getter, and setter): its struct holds each in an accessor slot.
     */
    accessors?: readonly RecordAccessorDemand[];
    /**
     * A union whose records hold fields only some members declare: its
     * struct stores every member's fields rather than their common view.
     */
    armFields?: true;
    /**
     * A closed record type an open string-keyed record is converted into:
     * it is a view of that record (one object), its slots its entries.
     */
    view?: true;
}

/** A storage a record type was demanded as, and the node that demanded it, for a conflict's refusal. */
export interface RecordStorageSite {
    readonly storage: string;
    readonly node: ts.Node;
}







/** A property a converted record reads through a getter, and writes through a setter. */
export interface RecordAccessorDemand {
    readonly name: string;
    readonly setter: boolean;
    /** A property definition installs an own accessor, not a class prototype accessor. */
    readonly own?: true;
}









