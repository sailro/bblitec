/**
 * The sprite handle machine of both families, lowered from the pin: the
 * stable-id tables of `sprite-2d-handle.ts` and
 * `billboard-sprite-handle.ts`, and the add, update, swap-remove, clear and
 * dirty range of the index module each stands on. A layer or a system is a
 * view of its native record; the instance writer, the capacity growth and
 * the frame update are those modules' numeric lowerings
 * (`lowerSpriteInstances`, `lowerSpriteCapacity`, `lowerBillboardInstances`).
 */
import ts from "typescript";
import type { LoweringContext } from "./context.js";
import {
    type CallAdapter,
    type MemberSpec,
    PinnedRecordModel,
    type RecordSpec,
} from "./pinned-record-lowerer.js";
import {
    descriptor,
    field,
    optionalOf,
    reads,
    recordOf,
    recordScalars,
    tupleOf,
    typedF32,
} from "./record-shapes.js";

const { number } = recordScalars;

/** What one sprite family's lowering names. */
interface SpriteFamily {
    readonly indexModule: string;
    readonly handleModule: string;
    /** The view struct of the layer or system, over its native record. */
    readonly view: string;
    readonly record: string;
    /** The pinned names of the owner, its handle and the handle module's records. */
    readonly owner: readonly string[];
    readonly handle: string;
    readonly handleOwner: string;
    readonly state: string;
    readonly hooks: string;
    readonly props: string;
    readonly nativeProps: string;
    /** The properties an add requires: pinned name, native field, lanes. */
    readonly required: readonly (readonly [string, string, number])[];
    readonly version: string;
    readonly members: readonly (readonly [string, MemberSpec])[];
    readonly handleFunctions: readonly string[];
    readonly indexFunctions: readonly string[];
    /** The index function whose previous-instance view the writer takes itself. */
    readonly update: string;
    readonly adapters: readonly (readonly [string, CallAdapter])[];
}

/** An integer the native record keeps, read and written as a number. */
const counter = (name: string): MemberSpec => ({
    shape: number,
    access: (owner) => `static_cast<double>(${owner}.record->${name})`,
    assign: (owner, value) =>
        `${owner}.record->${name} = static_cast<std::uint32_t>(${value})`,
});
/** A member of the native record, read and written in place. */
const recordMember = (shape: MemberSpec["shape"], name: string): MemberSpec =>
    reads(shape, (owner) => `${owner}.record->${name}`);
/** A handle structure the record owns from the first handle on. */
const held = (name: string, member: string): MemberSpec => ({
    ...recordMember(optionalOf(recordOf(name)), `${member}.get()`),
    assign: (owner, value) => `${owner}.record->${member}.reset(${value})`,
});

/** An instance's index as the integer the writers place its lanes by. */
const slotOf = (index: string): string => `gpu_u32(gpu_size(${index}))`;

const isAdd = (call: ts.CallExpression | ts.NewExpression): boolean =>
    call.arguments?.[3]?.kind === ts.SyntaxKind.NullKeyword;

const sprite2D = (ySort: boolean): SpriteFamily => {
    const module = "src/sprite/sprite-2d.ts";
    const hook = (name: string): readonly [string, CallAdapter] => [
        `_getSprite2DYSortHook()?.${name}`,
        {
            cpp: (argument, call) =>
                ySort
                    ? `observe_y_sort_${name}(${[
                          `*${argument(0)}.record`,
                          ...call
                              .arguments!.slice(1)
                              .map((_, index) => argument(index + 1)),
                      ].join(", ")})`
                    : null,
        },
    ];
    return {
        indexModule: module,
        handleModule: "src/sprite/sprite-2d-handle.ts",
        view: "Sprite2DLayerView",
        record: "Sprite2DLayerRecord",
        owner: ["Sprite2DLayer", "Sprite2DLayerWithHandles"],
        handle: "Sprite2DHandle",
        handleOwner: "layer",
        state: "Sprite2DHandleState",
        hooks: "Sprite2DIndexHandleHooks",
        props: "Sprite2DProps",
        nativeProps: "Sprite2DProps",
        required: [["positionPx", "position_px", 2]],
        version: "version",
        members: [
            ["_dirtyMin", counter("dirty_sprite_begin")],
            ["_dirtyMax", counter("dirty_sprite_end")],
        ],
        handleFunctions: [
            "addSprite2D",
            "updateSprite2D",
            "removeSprite2D",
            "setSprite2DFrame",
            "getSprite2DHandleIndex",
            "isSprite2DHandleAlive",
        ],
        indexFunctions: [
            "_setSprite2DCount",
            "_markSprite2DDirty",
            "addSprite2DIndex",
            "updateSprite2DIndex",
            "removeSprite2DIndex",
            "clearSprite2DLayer",
        ],
        update: "updateSprite2DIndex",
        adapters: [
            [
                `${module}#growCapacity`,
                {
                    cpp: (argument) =>
                        `grow_sprite_capacity(*${argument(0)}.record, ${argument(1)})`,
                },
            ],
            [
                `${module}#writeInstance`,
                {
                    cpp: (argument, call) =>
                        `write_sprite_instance(*${argument(0)}.record, *${argument(0)}.atlas, ${slotOf(argument(1))}, ${argument(2)}, ${isAdd(call)})`,
                },
            ],
            [
                `${module}#setSprite2DFrameIndex`,
                {
                    cpp: (argument) =>
                        `set_sprite_frame(*${argument(0)}.record, *${argument(0)}.atlas, ${slotOf(argument(1))}, ${argument(2)})`,
                },
            ],
            // The widened layout zeroes its rows when it allocates them.
            ["layer._vertexExtension?._initInstance", { cpp: () => null }],
            ...["add", "remove", "clear", "dirty"].map(hook),
        ],
    };
};

const billboard = (): SpriteFamily => {
    const module = "src/sprite/billboard-sprite.ts";
    // The native upload compares the version stamp and keeps no range.
    const range: MemberSpec = {
        shape: number,
        assign: (_, value) => `static_cast<void>(${value})`,
    };
    return {
        indexModule: module,
        handleModule: "src/sprite/billboard-sprite-handle.ts",
        view: "BillboardSystemView",
        record: "BillboardSystemRecord",
        owner: ["BillboardSpriteSystem", "BillboardSystemWithHandles"],
        handle: "BillboardSpriteHandle",
        handleOwner: "system",
        state: "BillboardHandleState",
        hooks: "BillboardIndexHandleHooks",
        props: "BillboardSpriteInit",
        nativeProps: "BillboardSpriteProps",
        required: [
            ["position", "position", 3],
            ["sizeWorld", "size_world", 2],
        ],
        version: "instance_version",
        members: [
            ["_dirtyMin", range],
            ["_dirtyMax", range],
            [
                "_anchor",
                recordMember({ kind: "typed", element: "f64array" }, "anchor"),
            ],
        ],
        handleFunctions: [
            "addBillboardSprite",
            "updateBillboardSprite",
            "removeBillboardSprite",
            "setBillboardSpriteFrame",
            "isBillboardSpriteHandleAlive",
        ],
        indexFunctions: ["addBillboardSpriteIndex", "clearBillboardSprites"],
        update: "updateBillboardSpriteIndex",
        adapters: [
            [
                `${module}#markDirty`,
                {
                    cpp: (argument) =>
                        `mark_billboard_dirty(*${argument(0)}.record)`,
                },
            ],
            [
                `${module}#growCapacity`,
                {
                    cpp: (argument) =>
                        `grow_billboard_capacity(*${argument(0)}.record, ${argument(1)})`,
                },
            ],
            [
                `${module}#writeInstance`,
                {
                    cpp: (argument, call) =>
                        `write_billboard_instance(*${argument(0)}.record, *${argument(0)}.atlas, ${slotOf(argument(1))}, ${argument(2)}, ${isAdd(call)})`,
                },
            ],
            [
                `${module}#setBillboardSpriteFrameIndex`,
                {
                    cpp: (argument) =>
                        `set_billboard_instance_frame(*${argument(0)}.record, *${argument(0)}.atlas, ${slotOf(argument(1))}, ${argument(2)})`,
                },
            ],
        ],
    };
};

function familyRecords(family: SpriteFamily): {
    views: readonly RecordSpec[];
    emitted: readonly RecordSpec[];
} {
    const members: (readonly [string, MemberSpec])[] = [
        ["count", counter("count")],
        ["_capacity", counter("capacity")],
        ["_instanceFloatsPerSprite", counter("instance_floats_per_sprite")],
        ["_instanceData", recordMember(typedF32, "instance_data")],
        ["_savedSize", recordMember(typedF32, "saved_size")],
        [
            "_version",
            {
                shape: number,
                access: (owner) =>
                    `static_cast<double>(static_cast<std::int32_t>(${owner}.record->${family.version}))`,
                assign: (owner, value) =>
                    `advance_sprite_version(${owner}.record->${family.version}, ${value})`,
            },
        ],
        ["_handleState", held(family.state, "handle_state")],
        ["_handleHooks", held(family.hooks, "handle_hooks")],
        ...family.members,
    ];
    return {
        views: [
            {
                ...descriptor(family.owner[0]!, family.view, members),
                pinned: family.owner,
                borrowed: true,
            },
            {
                ...descriptor(
                    family.props,
                    family.nativeProps,
                    family.required.map(([name, native, lanes]) => [
                        name,
                        reads(
                            optionalOf(
                                tupleOf(
                                    Array.from({ length: lanes }, () => number),
                                ),
                            ),
                            (owner) =>
                                `(${owner}.has_${native} ? &${owner}.${native} : nullptr)`,
                        ),
                    ]),
                ),
                borrowed: true,
            },
        ],
        emitted: [
            ...[family.state, family.hooks].map((name) => ({
                pinned: [name],
                cpp: name,
                reference: true,
                owned: true,
            })),
            {
                pinned: [family.handle],
                cpp: `${family.handle}View`,
                reference: false,
                borrowed: true,
                members: new Map([
                    [family.handleOwner, field(recordOf(family.owner[0]!))],
                ]),
                omit: new Map([
                    ["_entityType", "The native handle's type is its tag."],
                ]),
            },
        ],
    };
}

/** The parts of one family's handle machine, in the order its source needs them. */
export interface LoweredSpriteHandles {
    readonly includes: readonly string[];
    /** The view, the pin's records and every function's declaration. */
    readonly declarations: string;
    /** The bodies, after the instance writer and the hooks they call. */
    readonly definitions: string;
}

function lowerFamily(
    context: LoweringContext,
    family: SpriteFamily,
): LoweredSpriteHandles {
    const { views, emitted } = familyRecords(family);
    const own = "The instance writer reads the previous row itself.";
    const model = new PinnedRecordModel(
        context,
        context.store.program.modules([
            family.indexModule,
            family.handleModule,
        ]),
        {
            records: [...views, ...emitted],
            values: new Map(),
            adapters: new Map(family.adapters),
            omittedLocals: new Map(
                ["base", "prev"].map((local) => [
                    `${family.indexModule}#${family.update}#${local}`,
                    own,
                ]),
            ),
        },
    );
    const { declarations, definitions } = model.lower([
        ...family.indexFunctions.map((name) =>
            model.functionDeclaration(family.indexModule, name),
        ),
        ...family.handleFunctions.map((name) =>
            model.functionDeclaration(family.handleModule, name),
        ),
    ]);
    const structs = model.structs([
        ...emitted.map((spec) => spec.pinned[0]!),
        ...model.literalRecords(),
    ]);
    return {
        includes: ["bblite/pinned_records.hpp", ...model.includes],
        declarations: `/** The pin's \`${family.owner[0]}\`, over its native record and the atlas it draws. */
struct ${family.view} {
    ${family.record}* record = nullptr;
    const SpriteAtlasRecord* atlas = nullptr;
};
${structs}
${declarations}`,
        definitions,
    };
}

export const lowerSprite2DHandles = (
    context: LoweringContext,
    options: { readonly ySort: boolean },
): LoweredSpriteHandles => lowerFamily(context, sprite2D(options.ySort));
export const lowerBillboardHandles = (
    context: LoweringContext,
): LoweredSpriteHandles => lowerFamily(context, billboard());
